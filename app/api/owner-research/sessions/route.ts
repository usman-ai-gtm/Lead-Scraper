import { NextResponse } from "next/server";
import crypto from "crypto";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { checkPrivateFeatureAccess } from "@/lib/private-features";
import { resolveProviderKey } from "@/lib/provider-credentials";
import { executeMultiProviderSearch } from "@/lib/search-providers";

export const dynamic = "force-dynamic";

function extractDomain(url?: string): string {
  if (!url) return "";
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const access = await checkPrivateFeatureAccess(user, "owner_live_research_studio");
  if (!access.allowed) {
    return NextResponse.json({ detail: "Forbidden: Owner Live Research Studio access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) return NextResponse.json({ sessions: [], results: [], imports: [] });

  const url = new URL(req.url);
  const sessionId = url.searchParams.get("session_id");
  const sql = getNeonSql()!;

  const [sessions, imports] = await Promise.all([
    sql.query("SELECT * FROM live_research_sessions ORDER BY created_at DESC LIMIT 30"),
    sql.query("SELECT * FROM live_research_imports ORDER BY created_at DESC LIMIT 20"),
  ]);

  let results: any[] = [];
  if (sessionId) {
    results = await sql.query(
      "SELECT * FROM live_research_results WHERE session_id = $1 ORDER BY id ASC",
      [sessionId]
    );
  } else if (sessions.length > 0) {
    results = await sql.query(
      "SELECT * FROM live_research_results WHERE session_id = $1 ORDER BY id ASC",
      [sessions[0].id]
    );
  }

  return NextResponse.json({ sessions, results, imports });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const access = await checkPrivateFeatureAccess(user, "owner_live_research_studio");
  if (!access.allowed) {
    return NextResponse.json({ detail: "Forbidden: Owner Live Research Studio access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database not configured" }, { status: 500 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const keyword = String(body.keyword || "").trim();
  const countries: string[] = Array.isArray(body.countries)
    ? body.countries.map((c: any) => String(c).trim()).filter(Boolean)
    : body.country
    ? [String(body.country).trim()]
    : ["United States"];
  const cities: string[] = Array.isArray(body.cities)
    ? body.cities.map((c: any) => String(c).trim()).filter(Boolean)
    : body.city
    ? String(body.city).split(",").map((c) => c.trim()).filter(Boolean)
    : [];
  const requestedQuantity = Math.max(1, Math.min(200, Number(body.requested_quantity) || 25));
  const sources: string[] = Array.isArray(body.sources) && body.sources.length > 0
    ? body.sources
    : ["google_maps_places", "web_search"];

  if (!keyword) {
    return NextResponse.json({ detail: "Search keyword is required" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const sessionId = `LRS-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const ownerId = Number(user.id || user.sub || 1);

  await sql.query(
    `INSERT INTO live_research_sessions
     (id, owner_user_id, keyword, countries, cities, requested_quantity, sources, status)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb, 'RUNNING')`,
    [
      sessionId,
      ownerId,
      keyword,
      JSON.stringify(countries),
      JSON.stringify(cities),
      requestedQuantity,
      JSON.stringify(sources),
    ]
  );

  const collected: any[] = [];
  const errors: string[] = [];
  const seenKeys = new Set<string>();

  const locations: Array<{ country: string; city: string }> = [];
  for (const country of countries) {
    if (cities.length > 0) {
      for (const city of cities) locations.push({ country, city });
    } else {
      locations.push({ country, city: "" });
    }
  }

  const googleMapsKey = await resolveProviderKey("google_maps", "GOOGLE_MAPS_API_KEY");
  const serperKey = await resolveProviderKey("serper", "SERPER_API_KEY");

  for (const loc of locations) {
    if (collected.length >= requestedQuantity) break;
    const queryText = [keyword, loc.city, loc.country].filter(Boolean).join(" ");

    // 1. Official Google Maps Places API if configured
    if (sources.includes("google_maps_places") && googleMapsKey) {
      try {
        const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": googleMapsKey,
            "X-Goog-FieldMask":
              "places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.primaryTypeDisplayName",
          },
          body: JSON.stringify({ textQuery: queryText, maxResultCount: 20 }),
        });
        if (res.ok) {
          const data = await res.json();
          for (const p of data.places || []) {
            if (collected.length >= requestedQuantity) break;
            const name = p.displayName?.text || "";
            if (!name) continue;
            const website = p.websiteUri || "";
            const domain = extractDomain(website);
            const dedupKey = `${name.toLowerCase()}|${domain || p.formattedAddress || ""}`;
            if (seenKeys.has(dedupKey)) continue;
            seenKeys.add(dedupKey);
            collected.push({
              business_name: name,
              category: p.primaryTypeDisplayName?.text || keyword,
              phone: p.nationalPhoneNumber || "",
              email: "",
              website,
              domain,
              address: p.formattedAddress || "",
              city: loc.city,
              country: loc.country,
              maps_url: p.googleMapsUri || "",
              source_url: p.googleMapsUri || website,
              source_provider: "Google Maps Places API",
              verification_status: "Publicly Listed",
              verification_checks: ["Google Places API v1"],
              raw_source_data: p,
            });
          }
        } else {
          errors.push(`Google Places API HTTP ${res.status} for "${queryText}"`);
        }
      } catch (e: any) {
        errors.push(`Google Places error: ${e.message}`);
      }
    }

    // 2. Serper Places if configured & still need results
    if (sources.includes("google_maps_places") && serperKey && collected.length < requestedQuantity) {
      try {
        const res = await fetch("https://google.serper.dev/places", {
          method: "POST",
          headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q: queryText, num: 20 }),
        });
        if (res.ok) {
          const data = await res.json();
          for (const p of data.places || []) {
            if (collected.length >= requestedQuantity) break;
            const name = String(p.title || "").trim();
            if (!name) continue;
            const website = String(p.website || "").trim();
            const domain = extractDomain(website);
            const dedupKey = `${name.toLowerCase()}|${domain || p.address || ""}`;
            if (seenKeys.has(dedupKey)) continue;
            seenKeys.add(dedupKey);
            const mapsUrl = p.cid
              ? `https://www.google.com/maps?cid=${p.cid}`
              : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + " " + (p.address || ""))}`;
            collected.push({
              business_name: name,
              category: p.category || keyword,
              phone: p.phoneNumber || "",
              email: "",
              website,
              domain,
              address: p.address || "",
              city: loc.city,
              country: loc.country,
              maps_url: mapsUrl,
              source_url: website || mapsUrl,
              source_provider: "Serper Google Places",
              verification_status: "Publicly Listed",
              verification_checks: ["Serper Places"],
              raw_source_data: p,
            });
          }
        } else {
          errors.push(`Serper Places HTTP ${res.status} for "${queryText}"`);
        }
      } catch (e: any) {
        errors.push(`Serper Places error: ${e.message}`);
      }
    }

    // 3. Multi-provider web search fallback
    if (sources.includes("web_search") && collected.length < requestedQuantity) {
      const webRes = await executeMultiProviderSearch(queryText, {
        numResults: Math.min(20, requestedQuantity - collected.length),
        targetCountry: loc.country,
      });
      if (webRes.error) errors.push(webRes.error);
      for (const item of webRes.results) {
        if (collected.length >= requestedQuantity) break;
        const domain = extractDomain(item.link);
        const dedupKey = `${item.title.toLowerCase()}|${domain}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        collected.push({
          business_name: item.title,
          category: keyword,
          phone: "",
          email: "",
          website: item.link,
          domain,
          address: "",
          city: loc.city,
          country: loc.country,
          maps_url: "",
          source_url: item.link,
          source_provider: webRes.providerUsed,
          verification_status: "Publicly Listed",
          verification_checks: [`Web Search (${webRes.providerUsed})`],
          raw_source_data: item,
        });
      }
    }
  }

  for (const row of collected) {
    const uid = `LRS-${crypto.randomBytes(6).toString("hex")}`;
    await sql.query(
      `INSERT INTO live_research_results
       (record_uid, session_id, business_name, category, phone, email, website, domain, address, city, country, maps_url, source_url, source_provider, verification_status, verification_checks, raw_source_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb)`,
      [
        uid,
        sessionId,
        row.business_name,
        row.category,
        row.phone || null,
        row.email || null,
        row.website || null,
        row.domain || null,
        row.address || null,
        row.city || null,
        row.country || null,
        row.maps_url || null,
        row.source_url || null,
        row.source_provider,
        row.verification_status,
        JSON.stringify(row.verification_checks),
        JSON.stringify(row.raw_source_data),
      ]
    );
  }

  const finalStatus = collected.length > 0 ? "COMPLETED" : "COMPLETED_WITH_WARNINGS";
  await sql.query(
    `UPDATE live_research_sessions
     SET status = $1, results_count = $2, errors_json = $3::jsonb, completed_at = NOW(), updated_at = NOW()
     WHERE id = $4`,
    [finalStatus, collected.length, JSON.stringify(errors), sessionId]
  );

  const [sessionRows, savedResults] = await Promise.all([
    sql.query("SELECT * FROM live_research_sessions WHERE id = $1", [sessionId]),
    sql.query("SELECT * FROM live_research_results WHERE session_id = $1 ORDER BY id ASC", [sessionId]),
  ]);

  return NextResponse.json({
    session: sessionRows[0],
    results: savedResults,
    errors,
  });
}
