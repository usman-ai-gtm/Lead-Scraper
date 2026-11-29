# USMAN AI GTM — Provider Configuration Guide & Economics

## Overview

USMAN AI GTM features a comprehensive, modular provider system categorized strictly by API function. All credentials are encrypted server-side in Neon PostgreSQL (`owner_provider_credentials`) and masked (`••••••••`) in the Owner Dashboard.

---

## 1. Provider Categories & Supported Functions

### Category A: Web Search & SERP Extraction
Used for discovering live corporate websites, SERP snippets, and local places.

| Provider | Supported Engine | Fallback Priority | Free / Quota Notes | Env Variable |
|---|---|---|---|---|
| **Serper API** | Google Search & Places | Priority 1 | $50 for 50,000 queries ($0.001/query) | `SERPER_API_KEY` |
| **SerpAPI** | Google SERP & Google Maps | Priority 2 (Active Fallback) | 100 free searches/month; paid scaling | `SERPAPI_API_KEY` |
| **Tavily AI Search** | Agentic Factual Web Search | Priority 3 (Active Fallback) | 1,000 free searches/month | `TAVILY_API_KEY` |
| **Exa AI Search** | Neural Web Search | Priority 4 (Active Fallback) | 1,000 free searches on signup | `EXA_API_KEY` |

### Category B: Website Crawling & Scraping
Used for extracting emails, phones, social links, and structured JSON-LD schemas from candidate websites that block basic HTTP requests.

| Provider | Capabilities | Integration Mode | Env Variable |
|---|---|---|---|
| **Firecrawl** | Clean markdown extraction, anti-bot bypass | Fallback crawler in `crawlWebsiteForContacts` | `FIRECRAWL_API_KEY` |

### Category C: AI Model / LLM Inference
Used exclusively for natural-language query parsing, multi-country extraction, and contextual email personalization. **Never used as artificial proof that a phone number or email exists.**

| Provider | Recommended Model | Purpose | Env Variable |
|---|---|---|---|
| **Gemini AI Studio** | `gemini-3.5-flash-lite` | Primary query parser & cold outreach engine | `GEMINI_API_KEY` |
| **Groq Cloud** | `llama-3.3-70b-versatile` | Ultra-fast LPU inference fallback | `GROQ_API_KEY` |
| **Cerebras Cloud** | `llama3.1-70b` | High-throughput wafer inference | `CEREBRAS_API_KEY` |
| **SambaNova Cloud** | `Meta-Llama-3.1-70B-Instruct` | Enterprise LLM inference | `SAMBANOVA_API_KEY` |
| **OpenRouter AI** | `auto` / Multi-model gateway | Universal routing across 100+ open-weights models | `OPENROUTER_API_KEY` |
| **Cohere AI** | `command-r-plus` | Enterprise multilingual classification | `COHERE_API_KEY` |
| **DeepSeek API** | `deepseek-chat` | Low-cost reasoning & extraction | `DEEPSEEK_API_KEY` |
| **Cloudflare Workers AI** | `@cf/meta/llama-3.1-8b-instruct` | Serverless edge inference | `CLOUDFLARE_AI_KEY` |

### Category D: Free Global Business Registries (100% Free, Zero Key Needed)

| Registry | Coverage | API Endpoint | Notes |
|---|---|---|---|
| **GLEIF Registry** | 2.5M+ Global Legal Entities | `https://api.gleif.org` | Official international corporate registry |
| **OpenStreetMap** | Global addresses & coordinates | `https://nominatim.openstreetmap.org` | Free geocoder & locality resolver |

---

## 2. Exhausted Credit Handling & Multi-Provider Fallback Logic

When a user initiates a search in **Find Leads** or **Google Maps**:
1. The engine checks if the primary provider (`Serper`) is healthy and has credits.
2. If `Serper` returns HTTP 400 (`Not enough credits`) or HTTP 429, the system **does not fail or return zero leads**.
3. The engine automatically routes the request to **SerpAPI (Fallback 1)**.
4. If SerpAPI is unavailable, it cascades to **Tavily (Fallback 2)**, then **Exa (Fallback 3)**.
5. If all search providers are exhausted, the engine returns an honest, structured error (`PROVIDER_QUOTA_EXHAUSTED`, HTTP 503) detailing which providers were attempted.

---

## 3. Owner Dashboard API Key Management

1. Sign in as Master Owner and visit `/app/admin/providers`.
2. All 24 providers are displayed with their assigned category, model, priority, and masked keys (`••••••••`).
3. Click **Test Ping** on any provider to run a safe, non-credit-consuming ping check.
4. Click **Test All Configured** to evaluate latency and health across all active engines.
5. To update or add a key, submit the key in the update form; it is encrypted with AES-256-CBC in Neon PostgreSQL immediately.
