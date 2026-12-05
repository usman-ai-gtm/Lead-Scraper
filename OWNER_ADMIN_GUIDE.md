# Owner & Administrator Guide

Only authenticated Master Owner (`ADMIN` / `SUPER_ADMIN` / `MASTER_OWNER`) accounts may access `/app/admin/*` and `/app/owner-research`:

1. **Private Features & Client Access (`/app/admin/private-features`)**: Create private tools (default `MASTER_OWNER_ONLY`), switch visibility (`MASTER_OWNER_ONLY`, `SELECTED_CLIENTS`, `ALL_CLIENTS`, `DISABLED`), grant/revoke specific clients immediately, and inspect `private_feature_audit_logs`.
2. **Owner Live Research Studio (`/app/owner-research`)**: Run multi-country/multi-city searches, click **Export Research Workbook (.xlsx)** (6 sheets with clickable URLs), edit permitted fields in Excel/Sheets, upload the workbook to preview diffs and errors, and commit updates safely using `record_uid`.
3. **48 Hours Per Day 10 Lead (`/app/admin/free-48h`)**: Configure/test the encrypted Gemini API key and activate or revoke two-window (10/24h, max 20/48h) entitlements for selected clients without overwriting paid plans.
4. **Clients & Payments (`/app/admin/clients`, `/app/admin/payments`)**: Activate/lock accounts, assign Basic ($25/30d), Lifetime ($100), or Custom plans, configure bank/wallet methods, and approve/reject manual payment proofs.
5. **API Providers (`/app/admin/providers`)**: Add, rotate, enable/disable, prioritize, and live-test all 24 engines.
