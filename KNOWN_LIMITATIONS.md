# Known Limitations & Honest Operational Notes

1. **Provider Quotas**: Web discovery (Serper, SerpAPI, Tavily, Exa) and AI inference (Gemini, Groq, etc.) depend on external API credits configured by the owner. Exhausted keys are automatically skipped/circuit-broken rather than faking results.
2. **Vercel Serverless Cron Cadence**: `vercel.json` runs `/api/cold-campaigns/worker` once per minute (`* * * * *`). True sub-minute pacing or 50+ simultaneous sustained outbound workers requires an external persistent worker process (e.g., Railway/Render/Fly.io) pointing to the same Neon PostgreSQL database.
3. **Email Delivery vs Submission**: Gmail API confirmation establishes **Submission** to Google servers and returns `gmail_message_id`. True open/delivery/reply tracking outside Gmail Inbox webhook polling cannot be claimed from submission alone.
4. **Google Maps Live Extraction**: Uses official Google Places API v1 (when configured) or Serper Places / Nominatim fallback. No CAPTCHA bypassing or unauthorized headless scraping is used.
5. **Email Verification Truthfulness**: Extracted emails are labeled transparently (`Publicly Listed`, `Syntax Valid`, `Domain/MX Checked`, etc.) rather than falsely claiming active mailbox delivery without an SMTP/API verifier.
