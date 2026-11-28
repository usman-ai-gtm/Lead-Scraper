# USMAN AI GTM — External API Providers, Economics & Quotas

## Provider Ecosystem Overview

USMAN AI GTM uses a balanced hybrid architecture of paid search providers and free global registries to deliver maximum lead volume at minimal operational cost.

---

## 1. Provider Breakdown & Economics

| Provider | Purpose | Pricing / Quota | Key Features |
| :--- | :--- | :--- | :--- |
| **Serper.dev** | Real-time Google SERP & Maps Scraper | $50 for 50,000 searches ($0.001/search) | High-speed, structured JSON, rich snippet & Maps support |
| **Google Gemini API** | AI Intelligence & Multilingual Personalization | Generous Free Tier; $0.075 / 1M tokens on `gemini-3.5-flash-lite` | Multilingual intent, audio voice input, anti-hallucination |
| **GLEIF Registry** | Global Legal Entity Identifier Foundation | **100% FREE (No API key required)** | 2.5M+ verified international corporate entities & tax registries |
| **Nominatim / OSM** | OpenStreetMap Geocoding & Addresses | **100% FREE (No API key required)** | Global city, postal code, and coordinate lookups |
| **Google Cloud OAuth** | Gmail Outreach & User Single Sign-On | Free (Included in standard Google Cloud project) | Native deliverability from authentic customer mailboxes |

---

## 2. Serper Credit Management & Fallback Logic

- When Serper credits are active, the system fetches live, verified local business details from Google SERP and Maps.
- If credits run out (`Not enough credits`, HTTP 400), the backend cleanly catches the error and surfaces:
  ```json
  {
    "error": "External search provider credit quota is depleted.",
    "code": "PROVIDER_QUOTA_EXHAUSTED",
    "provider": "Serper",
    "action_required": "Please recharge Serper API credits in the Owner Dashboard or Serper console."
  }
  ```
- This ensures users are never confused by false "zero results" and owners are prompted to top up their account.

---

## 3. Free Provider Redundancy

For users on free trials or when external credits are exhausted, USMAN AI GTM can fall back to GLEIF and OpenStreetMap, allowing corporate entity lookup and address verification without third-party API expense.
