# USMAN AI GTM — System Architecture & Data Flow

## Architectural Overview

USMAN AI GTM is architected as a modern, unified Next.js 14 full-stack application running on serverless infrastructure. It does not depend on legacy stateful containers or background daemon workers; all operations are driven by HTTP API routes, pooled serverless SQL queries, and asynchronous client-orchestrated task steppers.

```
+-----------------------------------------------------------------------+
|                           CLIENT BROWSER                              |
|   Next.js 14 Client Components (React 18, Tailwind CSS, Lucide Icons)  |
|   LocalStorage (Session JWT, UI cache, transient preferences)         |
+-----------------------------------------------------------------------+
                                    |
                    HTTPS / JSON REST API Requests
                                    |
+-----------------------------------------------------------------------+
|                         VERCEL EDGE & SERVERLESS                      |
|                                                                       |
|   +-----------------------+   +------------------------------------+  |
|   | Authentication & RBAC |   | API Route Handlers (67 routes)     |  |
|   | - HMAC-SHA256 JWT     |   | - /api/leads/search                |  |
|   | - PBKDF2 Password Hashing| - /api/leads/maps/job/step          |  |
|   | - Workspace Scoping   |   | - /api/crm/deals & /pipeline       |  |
|   | - Feature Toggles     |   | - /api/outreach/generate-email     |  |
|   +-----------------------+   | - /api/admin/* (Owner controls)    |  |
|                               +------------------------------------+  |
+-----------------------------------------------------------------------+
           |                             |                     |
   SQL over HTTP                  External Search         AI Engine
           |                             |                     |
+-----------------------+    +-----------------------+    +--------------------+
|  NEON POSTGRESQL DB   |    | SERPER / GOOGLE SERP  |    | GOOGLE GEMINI API  |
|  - 39 Relational Tables    | - Web organic results |    | - gemini-3.5-flash |
|  - Pooled Connections |    | - Google Maps Places  |    | - NLP parsing      |
|  - Tenant Row Isolation|   | - Structured JSON-LD  |    | - Multilingual AI  |
+-----------------------+    +-----------------------+    +--------------------+
```

---

## 1. Authentication & Tenant Isolation Architecture

### Multi-Tenant Model
The application enforces strict tenant isolation using a `workspace_id` foreign key across all domain tables (`leads`, `crm_deals`, `search_records`, `workspace_profiles`, `email_accounts`, `account_audit_logs`).

- Every user belongs to a specific `workspace_id`.
- The authentication middleware (`getCurrentUserFromRequest` in `lib/serverless-auth.ts`) decodes the HMAC-SHA256 signed JWT from the `Authorization: Bearer <token>` header or session cookies.
- Queries always filter by `WHERE workspace_id = $X`. Users cannot read, update, or delete records belonging to another workspace.
- The Master Owner (`role = 'SUPER_ADMIN'` or `ADMIN`) has administrative visibility in dedicated `/app/admin/*` routes to manage client accounts, adjust quotas, and review audit logs.

### Dual-Method Authentication
1. **Manual Email & Password:** Passwords hashed with PBKDF2 (10,000 iterations, 64-byte salt, SHA-512) stored in `users.hashed_password`.
2. **Google OAuth 2.0:** Supports platform-shared client credentials or per-tenant custom credentials (`owner_platform_settings.oauth_mode`).

---

## 2. Lead Generation & Extraction Pipeline

### Pipeline Step Sequence
When a user submits a query in Find Leads (`/app/leads`) or Google Maps (`/app/google-maps`):

1. **Input Normalization & NLP Parsing (`lib/ai-search-parser.ts`):**
   - Analyzes user prompt using Gemini `gemini-3.5-flash-lite` or regex fallbacks.
   - Extracts: Keyword, target countries (supports 195 countries), cities, required contacts (`EMAIL_AND_PHONE`), business size, and buying signals.
2. **Query Routing & Serper Search (`lib/search-intelligence.ts`):**
   - Dispatches targeted queries to Serper Google Search / Google Maps API.
   - Handles pagination and transient HTTP 429/500 retries.
   - If Serper returns HTTP 400 (`Not enough credits`), the API returns structured error `PROVIDER_QUOTA_EXHAUSTED` (HTTP 503) instead of false zero leads.
3. **Structured Scraping & JSON-LD Crawling (`lib/search-intelligence.ts`):**
   - For each candidate result with an official website, fetches raw HTML.
   - Extracts `<script type="application/ld+json">` schemas (`Organization`, `LocalBusiness`).
   - Scrapes mailto links, tel links, and regex patterns for emails and international telephone numbers.
4. **Validation & Contact Requirement Enforcement:**
   - Validates email syntax, disposable domain filters, and phone length/format.
   - Separates results into **Verified Leads** (matching `EMAIL_AND_PHONE`) and **Partial Contact Leads** (available for one-click manual enrichment).
5. **Deduplication & Neon Storage (`lib/neon-db.ts`):**
   - Computes unique hashes across `workspace_id`, `domain`, `normalized_email`, `normalized_phone`.
   - Prevents duplicate insertions while allowing phone/email enrichment on existing records.

---

## 3. Mini CRM Architecture

The Mini CRM provides complete pipeline management without external dependencies:

- **Pipeline Stages:** 8 distinct stages (`New Lead` -> `Qualified` -> `Contacted` -> `Replied` -> `Meeting` -> `Proposal` -> `Won` -> `Lost`).
- **Data Persistence:** Backed directly by `crm_deals` and `leads` in Neon PostgreSQL.
- **RESTful Endpoints:**
  - `GET /api/crm/deals`: Lists workspace deals with linked company, lead score, and intent level.
  - `POST /api/crm/deals`: Creates new commercial opportunity in workspace.
  - `PUT /api/crm/deals/[id]/stage`: Live stage progression on drag-and-drop or dropdown selection.
  - `GET /api/crm/pipeline`: Computes aggregated pipeline value, won revenue, and stage distributions.
  - `PATCH /api/leads/[id]`: Updates lead-specific status, notes, tags, and WhatsApp status.

---

## 4. Scalability & Resilience

- **Cold Starts:** Edge and serverless routes initialize in < 150ms.
- **Database Pooling:** Uses `@neondatabase/serverless` HTTP pooling, avoiding PostgreSQL connection limit exhaustion.
- **Rate Limiting:** In-memory and database-backed rate limiting (`lib/rate-limit.ts`) prevents brute-force abuse on authentication and search endpoints.
