import { resolveProviderKey, recordProviderHealth } from "@/lib/provider-credentials";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export interface AiRouterResponse {
  ok: boolean;
  text: string;
  providerUsed: string;
  modelUsed: string;
  errors: string[];
}

interface LlmEndpointSpec {
  providerKey: string;
  envVar: string;
  type: "gemini" | "openai_compat" | "cohere";
  url: string;
  model: string;
}

const LLM_CANDIDATES: LlmEndpointSpec[] = [
  {
    providerKey: "gemini",
    envVar: "GEMINI_API_KEY",
    type: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent",
    model: "gemini-2.5-flash-lite",
  },
  {
    providerKey: "groq",
    envVar: "GROQ_API_KEY",
    type: "openai_compat",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
  },
  {
    providerKey: "cerebras",
    envVar: "CEREBRAS_API_KEY",
    type: "openai_compat",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "llama-3.3-70b",
  },
  {
    providerKey: "sambanova",
    envVar: "SAMBANOVA_API_KEY",
    type: "openai_compat",
    url: "https://api.sambanova.ai/v1/chat/completions",
    model: "Meta-Llama-3.1-70B-Instruct",
  },
  {
    providerKey: "openrouter",
    envVar: "OPENROUTER_API_KEY",
    type: "openai_compat",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "openrouter/auto",
  },
  {
    providerKey: "deepseek",
    envVar: "DEEPSEEK_API_KEY",
    type: "openai_compat",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
  },
  {
    providerKey: "aiml",
    envVar: "AIML_API_KEY",
    type: "openai_compat",
    url: "https://api.aimlapi.com/v1/chat/completions",
    model: "gpt-4o-mini",
  },
];

export async function callUnifiedAiRouter(
  prompt: string,
  options?: { jsonMode?: boolean; preferredProvider?: string; systemPrompt?: string }
): Promise<AiRouterResponse> {
  const errors: string[] = [];
  const disabledSet = new Set<string>();

  if (isNeonConfigured()) {
    try {
      const sql = getNeonSql()!;
      const rows = await sql.query(
        "SELECT provider_key, is_enabled, health_status FROM owner_provider_credentials"
      );
      for (const r of rows) {
        if (!r.is_enabled || r.health_status === "QUOTA_EXHAUSTED" || r.health_status === "HTTP_402") {
          disabledSet.add(r.provider_key);
        }
      }
    } catch {}
  }

  const ordered = options?.preferredProvider
    ? [
        ...LLM_CANDIDATES.filter((c) => c.providerKey === options.preferredProvider),
        ...LLM_CANDIDATES.filter((c) => c.providerKey !== options.preferredProvider),
      ]
    : LLM_CANDIDATES;

  for (const cand of ordered) {
    if (disabledSet.has(cand.providerKey)) continue;
    const key = await resolveProviderKey(cand.providerKey, cand.envVar);
    if (!key) continue;

    const t0 = Date.now();
    try {
      if (cand.type === "gemini") {
        const res = await fetch(cand.url, {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: options?.systemPrompt ? `${options.systemPrompt}\n\n${prompt}` : prompt }] }],
            ...(options?.jsonMode ? { generationConfig: { responseMimeType: "application/json" } } : {}),
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          if (text) {
            await recordProviderHealth(cand.providerKey, "CONNECTED", Date.now() - t0);
            return { ok: true, text, providerUsed: cand.providerKey, modelUsed: cand.model, errors };
          }
        } else {
          const msg = `Gemini HTTP ${res.status}`;
          errors.push(msg);
          if (res.status === 429 || res.status === 402) {
            await recordProviderHealth(cand.providerKey, "QUOTA_EXHAUSTED", Date.now() - t0, msg);
          }
        }
      } else if (cand.type === "openai_compat") {
        const messages: any[] = [];
        if (options?.systemPrompt) messages.push({ role: "system", content: options.systemPrompt });
        messages.push({ role: "user", content: prompt });

        const res = await fetch(cand.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: cand.model,
            messages,
            ...(options?.jsonMode ? { response_format: { type: "json_object" } } : {}),
            temperature: 0.4,
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (res.ok) {
          const data = await res.json();
          const text = data?.choices?.[0]?.message?.content || "";
          if (text) {
            await recordProviderHealth(cand.providerKey, "CONNECTED", Date.now() - t0);
            return { ok: true, text, providerUsed: cand.providerKey, modelUsed: cand.model, errors };
          }
        } else {
          const msg = `${cand.providerKey} HTTP ${res.status}`;
          errors.push(msg);
          if (res.status === 402) {
            await recordProviderHealth(cand.providerKey, "HTTP_402", Date.now() - t0, msg);
          }
        }
      }
    } catch (e: any) {
      errors.push(`${cand.providerKey}: ${e?.message || "timeout"}`);
    }
  }

  return { ok: false, text: "", providerUsed: "none", modelUsed: "none", errors };
}
