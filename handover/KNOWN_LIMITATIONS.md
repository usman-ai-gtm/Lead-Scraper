# USMAN AI GTM — Known Technical Constraints & Third-Party Limitations

## Transparency Notice

To ensure an honest, professional transaction with prospective buyers, this document records all operational constraints, third-party quotas, and system boundaries.

---

## 1. Third-Party Search Quotas (Serper.dev)

- **Current Status:** The active Serper API key on production has consumed its allocated search credits. Any search queries invoking Serper will return a clean `PROVIDER_QUOTA_EXHAUSTED` (HTTP 503) error response.
- **Resolution for Buyer:** The new owner must sign up at [serper.dev](https://serper.dev/) and recharge credits ($50 provides 50,000 search queries, equating to $0.001 per search). Once added to Vercel environment variables, search capabilities resume instantly.

---

## 2. Google OAuth & Gmail API Constraints

- **Unverified OAuth App State:** The Google OAuth client project is currently in the standard development/unverified state. When customers connect their Gmail account, Google displays an "Unverified App" warning screen (which users can bypass by clicking "Advanced -> Go to Usman AI").
- **Resolution for Buyer:** To remove the warning screen, the buyer can submit the OAuth consent screen for standard Google verification or use the platform's manual credential mode.
- **Daily Sending Caps:** Google imposes a standard limit of 500 emails/day for free Gmail accounts and 2,000 emails/day for Google Workspace (business) accounts.

---

## 3. Serverless Function Execution Timeouts

- Vercel Serverless Functions have an execution timeout of 60 seconds (Hobby tier: 10 seconds; Pro tier: 60 to 300 seconds).
- To prevent timeout aborts on large batch operations (e.g., scraping 100 leads at once), the system uses client-orchestrated chunking (`job/step`), processing leads in batches of 5 to 10 per request.

---

## 4. Contact Extraction Coverage

- **Web Crawling Limitations:** Some websites render contact information inside obfuscated JavaScript or image files, which cannot be extracted via standard HTML parsing.
- **Honest Classification:** When a lead possesses an official website but no public email/phone could be discovered, the engine classifies it as a **Partial Contact** rather than generating fake contact details.
