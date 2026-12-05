# Commercial Handover Checklist

## Verification Evidence Summary
- **TypeScript Build (`tsc --noEmit`)**: Verified 0 compile errors.
- **Neon Database**: Verified all 52 tables (40 core + 12 Master Upgrade tables), preserving all existing customers (16), workspaces (21), leads (49), search records (4), Gmail accounts (5), and 22 encrypted provider keys + 2 free registries.
- **Concurrency & Isolation**: Verified 50 concurrent quota reservation requests on `free_48h_entitlements` (10 allowed, 40 blocked), strict `MASTER_OWNER_ONLY` default on private features, and multi-tenant `workspace_id` scoping across APIs.

## Handover Transfer Steps for Buyer / New Owner
1. Transfer GitHub repository (`usman-ai-gtm/Lead-Scraper`), Neon PostgreSQL project, and Vercel deployment ownership.
2. Rotate `SECRET_KEY`, `ENCRYPTION_SECRET`, and `CRON_SECRET` in Vercel Environment Variables if transferring ownership of existing encryption domains (re-enter provider keys in `/app/admin/providers` if `ENCRYPTION_SECRET` is rotated).
3. Configure Google Cloud OAuth Web Client credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`).
4. Review `/app/admin/payments` to update manual payment receiver details (bank/Meezan/Easypaisa/JazzCash/Payoneer) to the buyer's accounts.
5. Run a smoke test across Search -> Search Groups -> Outreach -> Gmail Test Send -> `.xlsx` Export.
