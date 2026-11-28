# USMAN AI GTM — Database Architecture & Schema Specification

## Overview

The database layer runs on **Neon Serverless PostgreSQL**. It comprises 39 relational tables engineered for multi-tenant isolation, customer lifecycle tracking, credit quota enforcement, and lead data durability.

---

## Core Schema Tables & Relationships

```
+------------------+         +--------------------+         +--------------------+
|      users       | 1 --- * |    workspaces      | 1 --- * |       leads        |
| - id             |         | - id               |         | - id               |
| - email          |         | - name             |         | - workspace_id     |
| - hashed_password|         | - plan             |         | - business_name    |
| - role           |         | - quota_limit      |         | - email, phone     |
| - workspace_id   |         +--------------------+         | - crm_stage        |
+------------------+                    |                   +--------------------+
                                        |                             |
                                        | 1                           | 1
                                        |                             |
                                        *                             *
                             +--------------------+         +--------------------+
                             |     crm_deals      |         |  email_accounts    |
                             | - id               |         | - id               |
                             | - workspace_id     |         | - workspace_id     |
                             | - lead_id          |         | - sender_email     |
                             | - stage            |         | - refresh_token    |
                             | - amount           |         +--------------------+
                             +--------------------+
```

---

## Detailed Table Dictionary

### 1. `users` (Authentication & Plan Status)
Stores administrative and customer credentials, subscription terms, and usage quotas.
- `id` (SERIAL PRIMARY KEY)
- `email` (TEXT UNIQUE NOT NULL)
- `hashed_password` (TEXT): PBKDF2 hash with embedded salt.
- `role` (TEXT): `'SUPER_ADMIN'`, `'ADMIN'`, `'CLIENT'`, or `'FREE_PREVIEW'`.
- `workspace_id` (INTEGER REFERENCES workspaces(id))
- `plan` (TEXT): `'STARTER'`, `'PROFESSIONAL'`, `'AGENCY'`, `'CUSTOM'`, or `'LIFETIME'`.
- `subscription_status` (TEXT): `'ACTIVE'`, `'EXPIRED'`, `'SUSPENDED'`, `'PENDING'`.
- `subscription_expires_at` (TIMESTAMPTZ): Enforces access cutoff.
- `max_leads_quota` (INTEGER): Maximum leads allowable for generation.
- `session_version` (INTEGER): Incrementing counter for instant session invalidation.
- `google_sub` (TEXT UNIQUE): Google OAuth subject identifier.

### 2. `workspaces` (Tenant Isolation)
Defines tenant boundaries. All customer data belongs to a workspace.
- `id` (SERIAL PRIMARY KEY)
- `name` (TEXT NOT NULL)
- `created_at` (TIMESTAMPTZ DEFAULT NOW())
- `updated_at` (TIMESTAMPTZ DEFAULT NOW())

### 3. `leads` (Discovered B2B Prospect Repository)
Holds enriched B2B leads generated from Web Search, Google Maps, or manual imports.
- `id` (SERIAL PRIMARY KEY)
- `workspace_id` (INTEGER NOT NULL)
- `business_name` (TEXT NOT NULL)
- `category` / `industry` (TEXT)
- `address`, `city`, `state`, `country`, `postal_code` (TEXT)
- `phone` (TEXT): Normalized international format.
- `website`, `domain` (TEXT)
- `email` (TEXT): Verified prospect email address.
- `email_status` (TEXT): `'VERIFIED'`, `'EXTRACTED'`, `'UNVERIFIED'`.
- `source` (TEXT): `'Google Search'`, `'Google Maps'`, `'GLEIF'`, etc.
- `lead_score` (INTEGER 0-100): Composite ICP fit score.
- `crm_stage` (TEXT): Current sales status (`'New Lead'`, `'Contacted'`, `'Won'`, etc.).
- `notes` (TEXT): User-added CRM intelligence notes.
- `tags` (TEXT): Custom user categorizations.
- `whatsapp_status` (TEXT): `'CONFIRMED'`, `'NOT_CONFIRMED'`, `'NOT_CHECKED'`.
- `personalized_email_subject` (TEXT): AI-generated outreach subject.
- `personalized_email_body` (TEXT): AI-generated personalized pitch.

### 4. `crm_deals` (Sales Pipeline Opportunities)
Powers the Mini CRM Kanban board and revenue forecasting.
- `id` (SERIAL PRIMARY KEY)
- `workspace_id` (INTEGER NOT NULL)
- `lead_id` (INTEGER REFERENCES leads(id) ON DELETE SET NULL)
- `title` (TEXT NOT NULL)
- `stage` (TEXT NOT NULL DEFAULT 'New Lead')
- `amount` (REAL DEFAULT 0)
- `currency` (TEXT DEFAULT 'USD')
- `probability` (INTEGER DEFAULT 50)
- `expected_close_date` (TEXT)
- `owner` (TEXT)
- `created_at`, `updated_at` (TEXT)

### 5. `workspace_profiles` (Authoritative Business Context)
Configures company details used by the AI engine to generate contextual emails.
- `id` (SERIAL PRIMARY KEY)
- `workspace_id` (INTEGER UNIQUE NOT NULL)
- `business_name` (TEXT NOT NULL)
- `website` (TEXT)
- `products_services` (TEXT)
- `target_customer_type` (TEXT)
- `preferred_outreach_language` (TEXT)
- `sender_name`, `sender_title` (TEXT)

### 6. `account_audit_logs` (Security & Audit Trail)
Maintains an immutable record of all security-sensitive actions.
- `id` (SERIAL PRIMARY KEY)
- `workspace_id` (INTEGER)
- `actor` (TEXT NOT NULL): Email or username of the user taking action.
- `account_id` (INTEGER): Target account ID.
- `action` (TEXT NOT NULL): E.g., `'USER_LOGIN'`, `'FIND_LEADS_SEARCH'`, `'PAYMENT_APPROVED'`.
- `result` (TEXT NOT NULL): `'SUCCESS'` or `'FAILURE'`.
- `details` (TEXT): JSON-encoded metadata (IP address, search params, quota changes).
- `timestamp` (TIMESTAMPTZ DEFAULT NOW())

---

## Indexes & Query Optimization

The following indexes ensure sub-50ms query response times:
```sql
CREATE INDEX IF NOT EXISTS idx_leads_workspace ON leads(workspace_id);
CREATE INDEX IF NOT EXISTS idx_leads_workspace_email ON leads(workspace_id, normalized_email);
CREATE INDEX IF NOT EXISTS idx_leads_workspace_domain ON leads(workspace_id, normalized_domain);
CREATE INDEX IF NOT EXISTS idx_crm_deals_workspace ON crm_deals(workspace_id);
CREATE INDEX IF NOT EXISTS idx_search_records_workspace ON search_records(workspace_id);
CREATE INDEX IF NOT EXISTS idx_audit_workspace ON account_audit_logs(workspace_id);
```
