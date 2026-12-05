# Database Backup & Restore Guide

1. **Logical Backups (`pg_dump`)**:
   - Export full schema and data without altering production:
     `pg_dump "$DATABASE_URL" --format=custom --no-owner -f usman_ai_gtm_backup.dump`
2. **Restore**:
   - Restore to a staging or recovery Neon branch first:
     `pg_restore --dbname="$NEW_DATABASE_URL" --no-owner usman_ai_gtm_backup.dump`
3. **Neon Point-in-Time Recovery (PITR) & Branching**:
   - Use Neon Console **Branches** to snapshot production instantly before testing migrations (`CREATE TABLE IF NOT EXISTS` additive design ensures zero destructive schema drops).
4. **Critical Preservation Tables**:
   - `users`, `workspaces`, `leads`, `search_records`, `search_groups`, `group_leads`, `email_accounts`, `owner_provider_credentials`, `payment_submissions`, `cold_campaigns`, `free_48h_entitlements`.
