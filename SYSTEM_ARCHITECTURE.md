# System Architecture

- **Frontend & Serverless API**: Next.js 14 (`app/` App Router, Tailwind CSS Light/Dark themes).
- **Database**: Neon Serverless PostgreSQL (`@neondatabase/serverless`) with 52 total tables (40 core + 12 Master Upgrade tables added via `migrations/20261203_master_upgrade.sql` and `migrations/20261204_crm_groups_selection.sql`).
- **Authentication & Isolation**: HS256 JWT tokens + PBKDF2-SHA256 salted password hashes (`lib/serverless-auth.ts`). Every client query scopes strictly by authoritative `workspace_id` / `user_id` resolved server-side.
- **Provider & AI Routing**:
  - Web Search (`lib/search-providers.ts`): Serper -> SerpAPI -> Tavily -> Exa with 15-minute circuit breaking for exhausted quotas.
  - LLM Inference (`lib/ai-router.ts`): Gemini -> Groq -> Cerebras -> SambaNova -> OpenRouter -> DeepSeek -> AIML.
- **Background Queue**: Persistent PostgreSQL queue (`cold_campaigns`, `cold_campaign_recipients`) dispatched by `/api/cold-campaigns/worker` on a 1-minute Vercel Cron (`vercel.json`) and Google Maps batch runner (`lib/maps-extractor.ts`).
