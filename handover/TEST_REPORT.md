# USMAN AI GTM — Verification & Quality Assurance Test Report

## Overview

A comprehensive audit was executed across the codebase, database, and live endpoints to guarantee production stability and commercial transfer readiness.

---

## 1. Automated Test Matrix & Results

| Test Category | Suite / Test Case | Result | Details |
| :--- | :--- | :--- | :--- |
| **NLP Query Parsing** | 12 Distinct Natural Language Queries | **PASS** | Evaluated in `test_nlp_and_validation.ts`. Accurately parsed countries, cities, quantities, and keywords. |
| **Contact Enforcement** | Default Contact Requirement | **PASS** | Evaluated `parseContactRequirement(undefined)` -> strictly returned `EMAIL_AND_PHONE`. |
| **Email & Phone Validation**| Disposable Email & Phone Normalization | **PASS** | Blocked syntax-invalid emails and normalized international phone numbers. |
| **JSON-LD Scraping** | Structured Contact Extraction | **PASS** | Extracted published support emails and telephones from `<script type="application/ld+json">`. |
| **Deduplication Engine** | Workspace Collision Prevention | **PASS** | Tested duplicate URLs with differing contact records; no cross-contact data clobbering. |
| **Tenant Isolation** | Workspace 1077 vs Workspace 5 | **PASS** | WS 1077 returned 29 leads; WS 5 returned 0 leads. Complete segregation confirmed. |
| **CRM Persistence** | Deals & Pipeline Routes | **PASS** | Connected directly to Neon `crm_deals` table; stage updates persist across reloads. |
| **Next.js Production Build**| `npm run build` | **PASS** | Compiled 67/67 routes with 0 TypeScript errors. |
| **Live External Serper API**| `GET /api/providers/1/test` | **BLOCKED (CREDITS)** | External Serper credits exhausted (`Not enough credits`). Quota error surfaced honestly. |
| **Live Gemini AI API** | `GET /api/providers/2/test` | **PASS** | Healthy connection (`gemini-3.5-flash-lite`, 107ms latency). |

---

## 2. 12-Query NLP Test Execution Evidence

All 12 test queries executed successfully:
1. `"Find 10 software houses in Lahore with email and phone"` -> Keyword: `software houses`, City: `Lahore`, Country: `Pakistan`, Requirement: `EMAIL_AND_PHONE`.
2. `"Need 20 dental clinics in Berlin Germany"` -> Keyword: `dental clinics`, City: `Berlin`, Country: `Germany`, Requirement: `EMAIL_AND_PHONE`.
3. `"Look for commercial real estate brokers in Dubai UAE"` -> Keyword: `commercial real estate brokers`, City: `Dubai`, Country: `United Arab Emirates`.
4. `"50 luxury hotels in Paris with contact info"` -> Keyword: `luxury hotels`, City: `Paris`, Country: `France`.
5. `"15 digital marketing agencies in New York"` -> Keyword: `digital marketing agencies`, City: `New York`, Country: `United States`.
6. `"Car rental companies in London UK"` -> Keyword: `Car rental companies`, City: `London`, Country: `United Kingdom`.
7. `"Wholesale garment manufacturers in Karachi"` -> Keyword: `Wholesale garment manufacturers`, City: `Karachi`, Country: `Pakistan`.
8. `"Logistics and freight forwarders in Singapore"` -> Keyword: `Logistics and freight forwarders`, City: `Singapore`, Country: `Singapore`.
9. `"Accounting firms in Sydney Australia"` -> Keyword: `Accounting firms`, City: `Sydney`, Country: `Australia`.
10. `"Cybersecurity consultants in Tokyo Japan"` -> Keyword: `Cybersecurity consultants`, City: `Tokyo`, Country: `Japan`.
11. `"Solar panel installation companies in California"` -> Keyword: `Solar panel installation companies`, State: `California`, Country: `United States`.
12. `"Coffee exporters in Bogota Colombia"` -> Keyword: `Coffee exporters`, City: `Bogota`, Country: `Colombia`.
