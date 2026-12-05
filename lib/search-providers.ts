import { resolveProviderKey, recordProviderHealth } from "@/lib/provider-credentials";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export interface UnifiedSearchOrganicResult {
  title: string;
  link: string;
  snippet: string;
  position?: number;
}

export interface UnifiedSearchResponse {
  providerUsed: "Serper" | "SerpAPI" | "Tavily" | "Exa" | "Fallback";
  results: UnifiedSearchOrganicResult[];
  error?: string;
  errorCode?: string;
}

/**
 * Checks whether a search provider is enabled and not recently marked QUOTA_EXHAUSTED
 * within the last 15 minutes so we never waste latency hitting exhausted credits repeatedly.
 */
async function getProviderCircuitStates(): Promise<Map<string, { enabled: boolean; exhaustedRecent: boolean }>> {
  const map = new Map<string, { enabled: boolean; exhaustedRecent: boolean }>();
  if (!isNeonConfigured()) return map;
  try {
    const sql = getNeonSql()!;
    const rows = await sql.query(
      "SELECT provider_key, is_enabled, health_status, last_tested_at FROM owner_provider_credentials WHERE provider_key IN ('serper','serpapi','tavily','exa')"
    );
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const r of rows) {
      const testedMs = r.last_tested_at ? new Date(r.last_tested_at).getTime() : 0;
      const exhaustedRecent =
        r.health_status === "QUOTA_EXHAUSTED" && testedMs > cutoff;
      map.set(r.provider_key, {
        enabled: Boolean(r.is_enabled),
        exhaustedRecent,
      });
    }
  } catch {}
  return map;
}

/**
 * Executes search query across configured search engines with circuit-breaking & seamless fallback.
 * Priority: 1. Serper -> 2. SerpAPI -> 3. Tavily -> 4. Exa
 */
export async function executeMultiProviderSearch(
  query: string,
  options?: {
    numResults?: number;
    countryCode?: string;
    targetCountry?: string;
  }
): Promise<UnifiedSearchResponse> {
  const num = options?.numResults || 10;
  const gl = options?.countryCode ? options.countryCode.toLowerCase() : "us";
  const errors: string[] = [];
  const circuit = await getProviderCircuitStates();

  // --- 1. Try Serper API ---
  const serperState = circuit.get("serper");
  if ((!serperState || (serperState.enabled && !serperState.exhaustedRecent))) {
    const serperKey = await resolveProviderKey("serper", "SERPER_API_KEY");
    if (serperKey) {
      const t0 = Date.now();
      try {
        const res = await fetch("https://google.serper.dev/search", {
          method: "POST",
          headers: {
            "X-API-KEY": serperKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ q: query, num: Math.min(num, 20), gl }),
          signal: AbortSignal.timeout(12000),
        });

        if (res.ok) {
          const data = await res.json().catch(() => null);
          const organic: UnifiedSearchOrganicResult[] = (data?.organic || []).map((item: any, idx: number) => ({
            title: String(item.title || "").trim(),
            link: String(item.link || "").trim(),
            snippet: String(item.snippet || "").trim(),
            position: idx + 1,
          }));
          if (organic.length > 0) {
            await recordProviderHealth("serper", "CONNECTED", Date.now() - t0);
            return { providerUsed: "Serper", results: organic };
          }
        } else {
          const errJson = await res.json().catch(() => ({}));
          const msg = String(errJson?.message || "");
          const isQuota = res.status === 400 || res.status === 402 || res.status === 429 || msg.toLowerCase().includes("credit");
          await recordProviderHealth("serper", isQuota ? "QUOTA_EXHAUSTED" : `HTTP_${res.status}`, Date.now() - t0, msg || `HTTP ${res.status}`);
          errors.push(`Serper: HTTP ${res.status} (${msg || "Not enough credits"})`);
        }
      } catch (e: any) {
        errors.push(`Serper error: ${e.message}`);
      }
    }
  } else if (serperState?.exhaustedRecent) {
    errors.push("Serper: Skipped (recently QUOTA_EXHAUSTED)");
  }

  // --- 2. Fallback to SerpAPI (Google Engine) ---
  const serpapiState = circuit.get("serpapi");
  if (!serpapiState || (serpapiState.enabled && !serpapiState.exhaustedRecent)) {
    const serpapiKey = await resolveProviderKey("serpapi", "SERPAPI_API_KEY");
    if (serpapiKey) {
      const t0 = Date.now();
      try {
        const params = new URLSearchParams({
          engine: "google",
          q: query,
          api_key: serpapiKey,
          num: String(Math.min(num, 20)),
          gl,
        });
        const res = await fetch(`https://serpapi.com/search.json?${params.toString()}`, {
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const organic: UnifiedSearchOrganicResult[] = (data?.organic_results || []).map((item: any, idx: number) => ({
            title: String(item.title || "").trim(),
            link: String(item.link || "").trim(),
            snippet: String(item.snippet || "").trim(),
            position: idx + 1,
          }));
          if (organic.length > 0) {
            await recordProviderHealth("serpapi", "CONNECTED", Date.now() - t0);
            return { providerUsed: "SerpAPI", results: organic };
          }
        } else {
          const isQuota = res.status === 429 || res.status === 402;
          await recordProviderHealth("serpapi", isQuota ? "QUOTA_EXHAUSTED" : `HTTP_${res.status}`, Date.now() - t0);
          errors.push(`SerpAPI: HTTP ${res.status}`);
        }
      } catch (e: any) {
        errors.push(`SerpAPI error: ${e.message}`);
      }
    }
  }

  // --- 3. Fallback to Tavily AI Search ---
  const tavilyState = circuit.get("tavily");
  if (!tavilyState || (tavilyState.enabled && !tavilyState.exhaustedRecent)) {
    const tavilyKey = await resolveProviderKey("tavily", "TAVILY_API_KEY");
    if (tavilyKey) {
      const t0 = Date.now();
      try {
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: tavilyKey,
            query,
            search_depth: "basic",
            max_results: Math.min(num, 15),
            include_domains: [],
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const organic: UnifiedSearchOrganicResult[] = (data?.results || []).map((item: any, idx: number) => ({
            title: String(item.title || "").trim(),
            link: String(item.url || "").trim(),
            snippet: String(item.content || "").trim(),
            position: idx + 1,
          }));
          if (organic.length > 0) {
            await recordProviderHealth("tavily", "CONNECTED", Date.now() - t0);
            return { providerUsed: "Tavily", results: organic };
          }
        } else {
          await recordProviderHealth("tavily", `HTTP_${res.status}`, Date.now() - t0);
          errors.push(`Tavily: HTTP ${res.status}`);
        }
      } catch (e: any) {
        errors.push(`Tavily error: ${e.message}`);
      }
    }
  }

  // --- 4. Fallback to Exa AI Search ---
  const exaState = circuit.get("exa");
  if (!exaState || (exaState.enabled && !exaState.exhaustedRecent)) {
    const exaKey = await resolveProviderKey("exa", "EXA_API_KEY");
    if (exaKey) {
      const t0 = Date.now();
      try {
        const res = await fetch("https://api.exa.ai/search", {
          method: "POST",
          headers: { "x-api-key": exaKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            query,
            num_results: Math.min(num, 15),
            use_autoprompt: true,
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const organic: UnifiedSearchOrganicResult[] = (data?.results || []).map((item: any, idx: number) => ({
            title: String(item.title || "").trim(),
            link: String(item.url || "").trim(),
            snippet: String(item.text || item.title || "").trim(),
            position: idx + 1,
          }));
          if (organic.length > 0) {
            await recordProviderHealth("exa", "CONNECTED", Date.now() - t0);
            return { providerUsed: "Exa", results: organic };
          }
        } else {
          await recordProviderHealth("exa", `HTTP_${res.status}`, Date.now() - t0);
          errors.push(`Exa: HTTP ${res.status}`);
        }
      } catch (e: any) {
        errors.push(`Exa error: ${e.message}`);
      }
    }
  }

  return {
    providerUsed: "Fallback",
    results: [],
    error: errors.length > 0 ? errors.join(" | ") : "All configured search providers returned 0 results.",
    errorCode: errors.some((e) => e.includes("credits") || e.includes("QUOTA_EXHAUSTED") || e.includes("429"))
      ? "PROVIDER_QUOTA_EXHAUSTED"
      : "NO_RESULTS",
  };
}
