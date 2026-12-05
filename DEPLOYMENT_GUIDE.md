# Deployment Guide (Vercel + Neon PostgreSQL)

1. **Database Migrations**:
   - Ensure `DATABASE_URL` points to your Neon PostgreSQL database.
   - Apply additive migrations idempotently:
     - `migrations/20261203_master_upgrade.sql`
     - `migrations/20261204_crm_groups_selection.sql`
2. **Required Vercel Environment Variables**:
   - `DATABASE_URL` — Neon pooled connection string.
   - `SECRET_KEY` — Strong random string for HS256 JWT and HMAC OAuth state signing.
   - `ENCRYPTION_SECRET` — Strong 32+ character key for provider/OAuth token encryption.
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` — Google OAuth web credentials.
   - `CRON_SECRET` — Bearer token protecting `/api/cold-campaigns/worker`.
3. **Vercel Cron (`vercel.json`)**:
   - Configured to invoke `/api/cold-campaigns/worker` every minute (`* * * * *`) for persistent queued campaign sending.
4. **Build & Verify**:
   - Run `npm run build` (`next build`) and inspect deployment health at `/api/health`.
