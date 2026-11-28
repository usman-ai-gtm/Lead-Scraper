# USMAN AI GTM — Database Backup, Export & Disaster Recovery Manual

## Overview

Because USMAN AI GTM stores all persistent data in **Neon Serverless PostgreSQL**, disaster recovery and backup procedures can be performed using standard PostgreSQL utilities (`pg_dump`, `pg_restore`) or via the automated point-in-time recovery (PITR) features of Neon.

---

## 1. Automated Backups via Neon

Neon automatically maintains continuous WAL (Write-Ahead Logging) archives and point-in-time restore capabilities:
- In the Neon Console, navigate to **Branches & Timelines**.
- You can restore the database to any past second within your retention window without disrupting active production traffic.

---

## 2. Manual Full Database Backup (`pg_dump`)

To export a full snapshot of the production database to your local machine:

```bash
# Set your Neon connection string
export DATABASE_URL="postgresql://user:password@ep-xyz-pooler.region.neon.tech/neondb?sslmode=require"

# Execute compressed custom-format dump
pg_dump "$DATABASE_URL" \
  --format=custom \
  --file=usman_ai_gtm_backup_$(date +%Y%m%d).dump \
  --verbose
```

To export as plain SQL statements:
```bash
pg_dump "$DATABASE_URL" \
  --format=plain \
  --file=usman_ai_gtm_schema_and_data.sql \
  --no-owner \
  --no-privileges
```

---

## 3. Restoring to a New Neon Project or Local PostgreSQL

To restore the backup into a fresh database instance:

```bash
# Create target database if needed
createdb -h localhost -U postgres usman_ai_db_restored

# Restore from custom-format dump
pg_restore -d "postgresql://user:password@ep-new-pooler.region.neon.tech/neondb?sslmode=require" \
  --clean \
  --if-exists \
  --no-owner \
  --verbose \
  usman_ai_gtm_backup_20261129.dump
```

---

## 4. Periodic Snapshot Script (Node.js)

A standalone script is provided in `scripts/backup-db.js` that can be scheduled via cron or GitHub Actions to export critical tables (`users`, `leads`, `crm_deals`, `workspace_profiles`) as JSON archives to private cloud storage.
