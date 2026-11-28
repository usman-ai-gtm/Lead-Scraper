# USMAN AI GTM — Commercial B2B SaaS Asset Overview & Handover Manual

## Executive Summary

**USMAN AI GTM** is a production-grade, multi-tenant B2B Sales Intelligence, Lead Generation Engine, and Lightweight CRM platform built on Next.js 14 (App Router) and Neon Serverless PostgreSQL. It is architected for immediate commercial monetization, offering enterprise prospecting, real-time Google Maps place enrichment, multi-language AI personalization, automated Gmail cold outreach, and client lifecycle management.

### Asset Valuation & Target Market
- **Target Sale Valuation:** PKR 200,000 – PKR 300,000 (approx. USD $720 – $1,100)
- **Target Buyer Profiles:**
  1. **B2B Growth Agencies & Consultancies** seeking proprietary software to offer managed prospecting or resell client sub-accounts.
  2. **Software Investors & Entrepreneurs** looking for a turnkey, fully configured B2B SaaS platform ready for customer onboarding.
  3. **Outbound Sales Organizations** requiring unlimited, cost-controlled prospecting and custom CRM pipelines without paying per-seat subscriptions to Apollo, ZoomInfo, or Seamless.

---

## Technical Stack Architecture

| Layer | Technology | Details |
| :--- | :--- | :--- |
| **Frontend Framework** | Next.js 14.2.20 | React 18, TypeScript, Tailwind CSS, Lucide Icons, Framer Motion |
| **Backend / API** | Next.js Edge & Node API Routes | 67 active API routes, Serverless functions, zero backend server maintenance |
| **Database** | Neon Serverless PostgreSQL | 39 relational tables, pooled HTTP SQL driver (`@neondatabase/serverless`) |
| **Authentication** | Custom Multi-Tenant Auth | PBKDF2 salt-hashed passwords, HMAC-SHA256 JWT, session invalidation |
| **Third-Party Identity** | Google OAuth 2.0 | Dual-mode: Platform Shared Credentials or Tenant Custom OAuth |
| **AI Intelligence** | Google Gemini (`gemini-3.5-flash-lite`) | NLP query parsing, multilingual email personalization, intent scoring |
| **Search & Discovery** | Serper Google Search & Maps API | Real-time SERP extraction, Google Maps places discovery, JSON-LD enrichment |
| **Global Registry** | GLEIF & OpenStreetMap | Free fallback business data (zero API key cost) |
| **Hosting & CI/CD** | Vercel Serverless Platform | Automatic git-triggered deployments, edge routing, SSL management |

---

## Key Core Modules

1. **Find Leads Engine (`/app/leads`):**
   - Natural Language query processing (e.g., `"Need 20 dental clinics in Berlin with email and phone"`).
   - Strict `EMAIL_AND_PHONE` requirement enforcement by default.
   - 8-stage live pipeline diagnostics with honest quota reporting.
   - Dual-tier results: Complete Verified Leads vs Partial Contacts.
   - Multi-country detection across 195 nations.

2. **Google Maps Business Prospector (`/app/google-maps`):**
   - High-precision local business discovery via Maps Places API.
   - Website crawling, structured JSON-LD scraping, and local phone extraction.
   - Direct WhatsApp verification and click-to-chat generation.

3. **Multi-Tenant Mini CRM (`/app/crm` & `/app/saved-leads`):**
   - 8-stage visual Kanban pipeline: `New Lead`, `Qualified`, `Contacted`, `Replied`, `Meeting`, `Proposal`, `Won`, `Lost`.
   - Real-time pipeline value and won revenue tracking.
   - Deal creation linked directly to discovered leads with workspace isolation.
   - Lead notes, priority tags, and follow-up scheduling.

4. **Intelligent Cold Email Assistant (`/app/cold-email`):**
   - Authoritative Business Profile integration.
   - Multilingual outreach generation matching recipient country (German, French, Spanish, Arabic, English).
   - Audio prompt recognition via Gemini Multimodal.
   - One-click Gmail dispatch via user-authenticated Google accounts.

5. **Master Owner Control Suite (`/app/admin/*`):**
   - Full tenant oversight (16 user accounts, workspaces, plan quotas).
   - Manual client provisioning with secure password setup.
   - Free Google Preview account lifecycle controls.
   - Payment method management (Easypaisa, JazzCash, Bank Transfer, Crypto).
   - Complete audit logging (`account_audit_logs`) tracking security and user actions.

---

## Commercial Value Proposition for Buyers

1. **Zero Recurring Infrastructure Costs:** Operates comfortably on Vercel Hobby/Pro and Neon Free/Scale tiers. Costs scale strictly with active customer usage.
2. **Turnkey Multi-Tenant Architecture:** Every customer receives an isolated workspace, independent lead repository, personalized business profile, and private Gmail integration.
3. **No Per-Seat Apollo Fees:** Generates real-time, freshly crawled leads directly from search engines and registries, avoiding stale contact databases.
4. **Immediate Monetization:** Includes ready-to-use pricing tiers (Starter, Professional, Agency, Lifetime), custom plan builder, and manual payment verification workflow.
