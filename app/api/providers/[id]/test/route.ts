import { NextResponse } from "next/server";
import { USMAN_DEFAULT_29_PROVIDERS } from "@/lib/default-providers";
import { getCurrentUserFromRequest, isAuthorizedOwner } from "@/lib/serverless-auth";
import { recordProviderHealth, resolveProviderKey } from "@/lib/provider-credentials";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  if (!isAuthorizedOwner(user)) {
    return NextResponse.json({ detail: "Forbidden: Administrator role required." }, { status: 403 });
  }

  const paramVal = params.id;
  const found = USMAN_DEFAULT_29_PROVIDERS.find(
    (p) => String(p.id) === paramVal || p.providerKey === paramVal
  );

  if (!found) {
    return NextResponse.json({ error: `Provider '${paramVal}' not found in registry.` }, { status: 404 });
  }

  const pKey = found.providerKey;
  const pName = found.name;

  // Free registries test immediately without keys
  if (pKey === "gleif") {
    const t0 = Date.now();
    try {
      const res = await fetch("https://api.gleif.org/api/v1/fuzzycompletions?field=entity.legalName&q=Apple", {
        headers: { Accept: "application/vnd.api+json" },
      });
      const latency = Date.now() - t0;
      const status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
      await recordProviderHealth(pKey, status, latency);
      return NextResponse.json({
        provider_name: pName,
        category: found.category,
        status,
        latency_ms: latency,
        message: `${pName} is active and responding (100% Free Public Registry).`,
      });
    } catch (e: any) {
      return NextResponse.json({ provider_name: pName, status: "TIMEOUT", latency_ms: Date.now() - t0, message: e.message });
    }
  }

  if (pKey === "osm") {
    const t0 = Date.now();
    try {
      const res = await fetch("https://nominatim.openstreetmap.org/search?format=json&q=London&limit=1", {
        headers: { "User-Agent": "UsmanAIGTM/3.0" },
      });
      const latency = Date.now() - t0;
      const status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
      await recordProviderHealth(pKey, status, latency);
      return NextResponse.json({
        provider_name: pName,
        category: found.category,
        status,
        latency_ms: latency,
        message: `${pName} is active and responding (100% Free Public Geocoder).`,
      });
    } catch (e: any) {
      return NextResponse.json({ provider_name: pName, status: "TIMEOUT", latency_ms: Date.now() - t0, message: e.message });
    }
  }

  // Resolve secret key from DB or process.env
  const secretKey = await resolveProviderKey(pKey, found.envVar);
  if (!secretKey) {
    await recordProviderHealth(pKey, "NOT_CONFIGURED", 0, "Missing credentials");
    return NextResponse.json({
      provider_name: pName,
      category: found.category,
      status: "NOT_CONFIGURED",
      latency_ms: 0,
      message: `${pName} is not configured with an API key.`,
    });
  }

  const t0 = Date.now();
  let status = "CONNECTED";
  let detailMsg = "";
  let remainingQuota = "";
  let discoveredModels: string[] = [];

  try {
    switch (pKey) {
      case "serper": {
        const res = await fetch("https://google.serper.dev/search", {
          method: "POST",
          headers: { "X-API-KEY": secretKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q: "ping", num: 1 }),
        });
        if (res.ok) {
          status = "CONNECTED";
        } else {
          const errBody = await res.json().catch(() => null);
          const msg = String(errBody?.message || errBody?.error || "");
          if (msg.toLowerCase().includes("credit") || res.status === 429) {
            status = "QUOTA_EXHAUSTED";
            detailMsg = "Not enough credits";
          } else {
            status = `HTTP_${res.status}`;
            detailMsg = msg;
          }
        }
        break;
      }

      case "serpapi": {
        const res = await fetch(
          `https://serpapi.com/search.json?q=ping&engine=google&api_key=${encodeURIComponent(secretKey)}&num=1`
        );
        if (res.ok) {
          status = "CONNECTED";
          remainingQuota = "Active";
        } else {
          status = `HTTP_${res.status}`;
          const d = await res.json().catch(() => ({}));
          detailMsg = d.error || `HTTP ${res.status}`;
        }
        break;
      }

      case "tavily": {
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: secretKey, query: "ping", max_results: 1 }),
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          detailMsg = d.detail?.error || "Error";
        }
        break;
      }

      case "exa": {
        const res = await fetch("https://api.exa.ai/search", {
          method: "POST",
          headers: { "x-api-key": secretKey, "Content-Type": "application/json" },
          body: JSON.stringify({ query: "ping", num_results: 1 }),
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "firecrawl": {
        const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
          method: "POST",
          headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com", formats: ["markdown"] }),
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        if (!res.ok) detailMsg = await res.text().catch(() => "");
        break;
      }

      case "gemini": {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(secretKey)}`
        );
        if (res.ok) {
          status = "CONNECTED";
          const d = await res.json().catch(() => null);
          const allModels = Array.isArray(d?.models) ? d.models : [];
          discoveredModels = allModels
            .filter(
              (m: any) =>
                Array.isArray(m?.supportedGenerationMethods) &&
                m.supportedGenerationMethods.includes("generateContent")
            )
            .map((m: any) => String(m.name || "").replace(/^models\//, ""))
            .filter(Boolean)
            .slice(0, 20);
        } else {
          status = `HTTP_${res.status}`;
          const errD = await res.json().catch(() => null);
          detailMsg = String(errD?.error?.message || `HTTP ${res.status}`);
        }
        break;
      }

      case "groq": {
        const res = await fetch("https://api.groq.com/openai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "cerebras": {
        const res = await fetch("https://api.cerebras.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "openrouter": {
        const res = await fetch("https://openrouter.ai/api/v1/auth/key", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "sambanova": {
        const res = await fetch("https://api.sambanova.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "aiml": {
        const res = await fetch("https://api.aimlapi.com/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "plugsky": {
        const res = await fetch("https://api.plugsky.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "deepseek": {
        const res = await fetch("https://api.deepseek.com/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "cloudflare": {
        const res = await fetch("https://api.cloudflare.com/client/v4/user/tokens/verify", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "cohere": {
        const res = await fetch("https://api.cohere.com/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "siliconflow": {
        const res = await fetch("https://api.siliconflow.cn/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "aion": {
        const res = await fetch("https://api.aionlabs.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "venice": {
        const res = await fetch("https://api.venice.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "deepinfra": {
        const res = await fetch("https://api.deepinfra.com/v1/openai/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "novita": {
        const res = await fetch("https://api.novita.ai/v3/openai/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "hyperbolic": {
        const res = await fetch("https://api.hyperbolic.xyz/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      case "friendli": {
        const res = await fetch("https://api.friendli.ai/serverless/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        status = res.ok ? "CONNECTED" : `HTTP_${res.status}`;
        break;
      }

      default: {
        status = "CONFIGURED";
        break;
      }
    }
  } catch (e: any) {
    status = "TIMEOUT";
    detailMsg = e.message || "Network timeout";
  }

  const latency = Date.now() - t0;
  await recordProviderHealth(pKey, status, latency, detailMsg);

  return NextResponse.json({
    provider_name: pName,
    provider_key: pKey,
    category: found.category,
    status,
    latency_ms: latency,
    remaining_quota: remainingQuota || undefined,
    ...(discoveredModels.length > 0 ? { models: discoveredModels } : {}),
    message: `${pName} health check: ${status}${detailMsg ? ` (${detailMsg})` : ""}`,
  });
}
