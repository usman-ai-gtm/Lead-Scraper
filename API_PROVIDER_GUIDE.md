# API Provider Guide

The platform tracks **22 API-key providers + 2 zero-key public registries** in `lib/default-providers.ts` and `owner_provider_credentials`:

- **Web Search**: Serper (`SERPER_API_KEY`), SerpAPI (`SERPAPI_API_KEY`), Tavily (`TAVILY_API_KEY`), Exa (`EXA_API_KEY`)
- **Website Crawling**: Firecrawl v1 (`FIRECRAWL_API_KEY`)
- **AI / LLM Models**: Gemini AI Studio (`GEMINI_API_KEY`), Groq (`GROQ_API_KEY`), Cerebras (`CEREBRAS_API_KEY`), SambaNova (`SAMBANOVA_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`), AIML (`AIML_API_KEY`), Plugsky (`PLUGSKY_API_KEY`), DeepSeek (`DEEPSEEK_API_KEY`), Cloudflare Workers AI (`CLOUDFLARE_AI_KEY`), Cohere (`COHERE_API_KEY`), SiliconFlow (`SILICONFLOW_API_KEY`), Aion Labs (`AION_API_KEY`), Venice.ai (`VENICE_API_KEY`), DeepInfra (`DEEPINFRA_API_KEY`), Novita (`NOVITA_API_KEY`), Hyperbolic (`HYPERBOLIC_API_KEY`), Friendli (`FRIENDLI_API_KEY`)
- **Public Registries (Zero Key)**: GLEIF Corporate Registry, OpenStreetMap Nominatim
- **Owner Research Places**: Official Google Maps Places API v1 (`GOOGLE_MAPS_API_KEY` or `google_maps` key in DB)

All keys are encrypted at rest via AES-256-CBC (`ENCRYPTION_SECRET`) and masked before UI display. Live pings are executed via `POST /api/providers/[id]/test`.
