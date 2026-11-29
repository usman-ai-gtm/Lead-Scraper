import { resolveProviderKey } from "@/lib/provider-credentials";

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
 * Executes search query across configured search engines with seamless fallback.
 * Order of execution:
 * 1. Serper API (Primary Google SERP)
 * 2. SerpAPI (Verified Backup Google SERP)
 * 3. Tavily AI Search (Agentic Factual Web Search)
 * 4. Exa AI Search (Neural Discovery)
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

  // --- 1. Try Serper API ---
  const serperKey = await resolveProviderKey("serper", "SERPER_API_KEY");
  if (serperKey) {
    try {
      const res = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          q: query,
          num: Math.min(num, 20),
          gl,
        }),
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
          return { providerUsed: "Serper", results: organic };
        }
      } else {
        const errJson = await res.json().catch(() => ({}));
        errors.push(`Serper: HTTP ${res.status} (${errJson?.message || "Not enough credits"})`);
      }
    } catch (e: any) {
      errors.push(`Serper error: ${e.message}`);
    }
  }

  // --- 2. Fallback to SerpAPI (Google Engine) ---
  const serpapiKey = await resolveProviderKey("serpapi", "SERPAPI_API_KEY");
  if (serpapiKey) {
    try {
      const params = new URLSearchParams({
        engine: "google",
        q: query,
        api_key: serpapiKey,
        num: String(Math.min(num, 20)),
        gl,
      });
      const res = await fetch(`https://serpapi.com/search.json?${params.toString()}`);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const organic: UnifiedSearchOrganicResult[] = (data?.organic_results || []).map((item: any, idx: number) => ({
          title: String(item.title || "").trim(),
          link: String(item.link || "").trim(),
          snippet: String(item.snippet || "").trim(),
          position: idx + 1,
        }));
        if (organic.length > 0) {
          return { providerUsed: "SerpAPI", results: organic };
        }
      } else {
        errors.push(`SerpAPI: HTTP ${res.status}`);
      }
    } catch (e: any) {
      errors.push(`SerpAPI error: ${e.message}`);
    }
  }

  // --- 3. Fallback to Tavily AI Search ---
  const tavilyKey = await resolveProviderKey("tavily", "TAVILY_API_KEY");
  if (tavilyKey) {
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
          return { providerUsed: "Tavily", results: organic };
        }
      } else {
        errors.push(`Tavily: HTTP ${res.status}`);
      }
    } catch (e: any) {
      errors.push(`Tavily error: ${e.message}`);
    }
  }

  // --- 4. Fallback to Exa AI Search ---
  const exaKey = await resolveProviderKey("exa", "EXA_API_KEY");
  if (exaKey) {
    try {
      const res = await fetch("https://api.exa.ai/search", {
        method: "POST",
        headers: {
          "x-api-key": exaKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query,
          num_results: Math.min(num, 15),
          use_autoprompt: true,
        }),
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
          return { providerUsed: "Exa", results: organic };
        }
      } else {
        errors.push(`Exa: HTTP ${res.status}`);
      }
    } catch (e: any) {
      errors.push(`Exa error: ${e.message}`);
    }
  }

  return {
    providerUsed: "Fallback",
    results: [],
    error: errors.length > 0 ? errors.join(" | ") : "All search providers returned 0 results.",
    errorCode: errors.some((e) => e.includes("credits") || e.includes("400") || e.includes("429"))
      ? "PROVIDER_QUOTA_EXHAUSTED"
      : "NO_RESULTS",
  };
}
