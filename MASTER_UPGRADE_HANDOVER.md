# USMAN AI GTM — Master Upgrade & Owner Handover Guide

## 1. New Architecture Overview
- **Master Owner Private Feature System** (`lib/private-features.ts`, `/app/admin/private-features`, `/api/admin/private-features`, `/api/private-features`): Server-side RBAC enforcing `MASTER_OWNER_ONLY`, `SELECTED_CLIENTS`, `ALL_CLIENTS`, and `DISABLED` with full audit logging.
- **Owner Live Research Studio** (`/app/owner-research`, `/api/owner-research/*`): Private by default (`MASTER_OWNER_ONLY`). Supports Google Maps Places API + Serper Places + Multi-Provider Web Search, `.xlsx` multi-sheet Research Workbook export with clickable URLs, blank template download, and Export -> Edit -> Import with preview, `record_uid` matching, duplicate detection, and row-level error reporting.
- **Independent Cold Email Campaign Studio** (`/app/cold-campaigns`, `/api/cold-campaigns/*`, `lib/cold-csv.ts`): Completely isolated from Lead Generation. RFC-4180 CSV parser (UTF-8 BOM, quoted commas, multiline bodies), per-recipient subject/message, Fixed or Random delay queue, and persistent Gmail OAuth dispatch (`/api/cold-campaigns/worker` via Vercel Cron every 1 minute).
- **Email Signature Studio** (`/app/signatures`, `/api/signatures/*`, `lib/signature-sanitizer.ts`): Multiple sanitized HTML + plain-text signatures per workspace, default selection, and campaign-level binding.
- **48 Hours Per Day 10 Lead** (`lib/free-48h.ts`, `/app/admin/free-48h`, `/api/admin/free-48h`, `/api/free-48h/research`): Two consecutive 24-hour windows (10 leads/window, max 20 leads/48h) enforced atomically in PostgreSQL, plus encrypted Gemini API key configuration and connection testing.

## 2. Database Migrations
Executed `migrations/20261203_master_upgrade.sql` additively against Neon PostgreSQL (preserving all existing 40 tables and data). Added 12 new tables:
`private_features`, `private_feature_access`, `private_feature_audit_logs`, `live_research_sessions`, `live_research_results`, `live_research_imports`, `cold_campaigns`, `cold_campaign_recipients`, `cold_campaign_send_logs`, `email_signatures`, `free_48h_entitlements`, `free_48h_usage_logs`.

## 3. Environment Variables & External Keys
- `DATABASE_URL`: Neon PostgreSQL connection string.
- `SECRET_KEY`: JWT & OAuth HMAC signing secret.
- `ENCRYPTION_SECRET`: AES-256-CBC secret for encrypting provider & Gemini API keys.
- `CRON_SECRET`: Optional bearer secret for `/api/cold-campaigns/worker` Vercel Cron.
- `GOOGLE_MAPS_API_KEY` (or configure `google_maps` in Owner API Center): Required for official Google Places API v1.
- `GEMINI_API_KEY` (or configure in `/app/admin/free-48h`): Required for Gemini Lead Research Provider.

## 4. Known Hosting Limitations
- **Vercel Serverless & Cron**: Vercel Hobby/Pro cron runs at most once per minute (`* * * * *`). Each invocation of `/api/cold-campaigns/worker` processes up to 10 due campaigns within serverless execution limits. For 50+ concurrent users sending high-volume queues simultaneously, an external dedicated worker (e.g., Railway/Render) is recommended.
