# USMAN AI GTM — Complete Feature Inventory & Route Catalog

## Overview

USMAN AI GTM features **67 active API routes** and **14 rich UI workspaces**, covering every facet of modern sales intelligence and pipeline management.

---

## 1. UI Workspaces & Pages

| Route | Purpose | Key Capabilities |
| :--- | :--- | :--- |
| `/` | Luxury Public Landing Page | Value proposition, feature showcases, interactive pricing builder |
| `/login` | Authentication Portal | Manual email/password login, Google OAuth SSO, recovery flows |
| `/app/leads` | Find Leads Discovery | Natural language prospecting, 8-stage live pipeline, verified contact filtering |
| `/app/google-maps` | Google Maps Engine | Local business scraping, place phone extraction, WhatsApp direct links |
| `/app/saved-leads` | Prospect Repository | Search history, multi-filter audit, CSV/JSON export, bulk deletion |
| `/app/crm` | Mini CRM Pipeline | 8-stage Kanban board, deal valuation, close dates, revenue tracking |
| `/app/cold-email` | Cold Email Assistant | AI multilingual generation, audio voice prompts, Gmail OAuth dispatch |
| `/app/business-profile` | Company Intelligence | Offer definition, ICP configuration, target language selection |
| `/app/pricing` | Client Upgrade Center | Plan selection, custom quotation calculator, payment receipt upload |
| `/app/settings` | User Account Settings | Password change, active session review, personal workspace profile |
| `/app/admin/users` | Owner User Management | Provision accounts, assign plans, edit quotas, reset passwords |
| `/app/admin/free-preview` | Google Preview Governance | Monitor incoming Google signups, grant trial credits, convert to clients |
| `/app/admin/payments` | Payment Verification | Review Easypaisa/JazzCash/Bank receipts, approve or reject subscriptions |
| `/app/admin/providers` | System API Status | Test Serper credits, Gemini intelligence, and free registry connectivity |

---

## 2. API Route Catalog (67 Endpoints)

- **Authentication & User Management:** `/api/auth/login`, `/api/auth/register`, `/api/auth/google`, `/api/auth/google/callback`, `/api/auth/logout`, `/api/auth/session`, `/api/auth/recover`
- **Lead Discovery & Extraction:** `/api/leads/search`, `/api/leads/maps`, `/api/leads/maps/job/start`, `/api/leads/maps/job/step`, `/api/leads/enrich`, `/api/leads/personalize`, `/api/leads/status`, `/api/leads/[id]`
- **Mini CRM & Pipeline:** `/api/crm/deals`, `/api/crm/deals/[id]`, `/api/crm/deals/[id]/stage`, `/api/crm/pipeline`, `/api/crm/companies`, `/api/crm/contacts`
- **Cold Email & Gmail:** `/api/outreach/generate-email`, `/api/gmail/connect`, `/api/gmail/send`, `/api/gmail/accounts`, `/api/gmail/disconnect`
- **Admin & Platform Control:** `/api/admin/users`, `/api/admin/users/[id]`, `/api/admin/payments`, `/api/admin/payments/[id]/verify`, `/api/admin/providers`, `/api/admin/free-preview`, `/api/admin/settings`, `/api/admin/audit`
