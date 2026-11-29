# USMAN AI GTM — Comprehensive Implementation Audit

## 1. Executive Summary

- **Audit Date:** November 29, 2026
- **Architecture:** Next.js 14 App Router (Full-Stack Serverless Edge/Node APIs), Neon Serverless PostgreSQL (39 tables), Tailwind CSS.
- **Root Cause of "Zero New Leads" & "Exhausted Credit Notice":**
  - The live search engine relied exclusively on `SERPER_API_KEY`.
  - Serper API returned `HTTP 400: {"message":"Not enough credits","statusCode":400}`.
  - No fallback search providers (SerpAPI, Tavily, Exa) were connected to the search flow.
  - The Owner Dashboard previously only displayed a hardcoded subset of 6 default providers in `USMAN_DEFAULT_29_PROVIDERS` and did not have persistent database storage for multi-provider API keys or fallback routing.
  - The Excel file contains 22 entries: **3 working search providers** (SerpAPI, Tavily, Exa) with verified remaining credits, **1 working crawler** (Firecrawl), and **17 AI model providers** (Groq, Cerebras, OpenRouter, Gemini, etc.).

---

## 2. Feature-by-Feature Technical Audit Table

| Feature | Existing Implementation | Identified Problem | Files Involved | Planned Fix |
|---|---|---|---|---|
| **API Provider Registry** | Static array `USMAN_DEFAULT_29_PROVIDERS` in `lib/default-providers.ts` exposing only 6 providers | Owner Dashboard showed only 3-4 active providers; 22 candidate keys from Excel were unmapped | `lib/default-providers.ts`, `app/api/providers/route.ts`, `app/app/admin/providers/page.tsx` | Build unified Provider Registry categorized into Web Search, Web Crawling, AI Model / LLM. Support database persistence in Neon `owner_provider_credentials` with encryption and masked display. |
| **Search Engine Provider Execution** | Hardcoded to Serper HTTP POST in `lib/search-intelligence.ts` and `app/api/leads/search/route.ts` | When Serper exhausts credits (HTTP 400), entire search terminates with `PROVIDER_QUOTA_EXHAUSTED` | `lib/search-intelligence.ts`, `app/api/leads/search/route.ts`, `lib/maps-extractor.ts` | Implement modular multi-provider search engine: Serper -> SerpAPI -> Tavily -> Exa -> Free Registries (GLEIF / Nominatim). If Serper is exhausted, seamlessly fallback to healthy SerpAPI/Tavily. |
| **Owner API Configuration & Testing** | Single endpoint `/api/providers/[id]/test` with rudimentary checks | Only tested Serper, Gemini, Groq; no testing for SerpAPI, Tavily, Exa, Firecrawl; no "Test All" button with live results | `app/api/providers/[id]/test/route.ts`, `app/app/admin/providers/page.tsx` | Add real connection test handlers for all categories (Search, Crawling, AI); add "Test All Configured Providers" with live health/quota reporting. |
| **Main Find Leads (`/app/leads`)** | 8-stage progress tracker and query variations | Aborted when primary search provider credit ran out; dropped incomplete records | `app/app/leads/page.tsx`, `app/api/leads/search/route.ts`, `lib/search-intelligence.ts` | Connect search fallback pipeline; enforce `EMAIL_AND_PHONE` default; display separate verified leads vs partial contacts with genuine source links. |
| **Website Extraction & Crawling** | Raw `fetch` and cheerio HTML scraping with regex and JSON-LD parser | Target websites with aggressive anti-bot protection return 403 or blank HTML | `lib/search-intelligence.ts`, `lib/maps-extractor.ts` | Add Firecrawl scraping integration as optional fallback when standard HTTP fetch fails on candidate domains. |
| **Google Maps Lead Generator** | Maps Places API via Serper | Fails when Serper credits are 0; no SerpAPI Google Maps engine fallback | `app/api/leads/maps/job/route.ts`, `lib/maps-extractor.ts`, `app/app/google-maps/page.tsx` | Add SerpAPI Google Maps search engine fallback (`engine=google_maps`); enrich missing phone with website phone. |
| **Final Results & Job Statuses** | Stepper in `/app/leads` and `/app/google-maps` | Jobs that encountered search failure left UI in ambiguous state | `app/app/leads/page.tsx`, `app/app/saved-leads/page.tsx`, `app/api/searches/route.ts` | Enforce explicit statuses: `Queued`, `Searching`, `Extracting`, `Processing`, `Saving`, `Completed`, `Completed with warnings`, `Failed`. |
| **Light & Dark Themes** | Dark Theme default throughout Tailwind CSS classes (`bg-black`, `border-white/10`, `text-white`) | No Light Theme toggle or styling; white mode looks inverted or unstyled | `app/globals.css`, `app/layout.tsx`, `components/Navbar.tsx`, `tailwind.config.ts`, all `app/app/*` pages | Implement clean, high-contrast, professional Light Theme with white cards, navy/charcoal typography, visible borders, and persistent toggle. |
| **Database Safety & Tenant Isolation** | Neon PostgreSQL with 39 tables | No table for persistent custom provider keys; all leads properly scoped by `workspace_id` | `lib/neon-db.ts`, `lib/serverless-auth.ts` | Add `owner_provider_credentials` table with workspace/role security and backward-compatible migrations. |
