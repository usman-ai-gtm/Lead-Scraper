# USMAN AI GTM — Local Chrome Agent (Free, Zero Paid APIs)

This lightweight, zero-dependency Node.js helper connects your **visible local Google Chrome browser** on your computer to the Owner-Only **Google Maps Research Studio**.

## Setup & Usage
1. Open **Google Maps Research Studio** in USMAN AI GTM (Master Owner account only).
2. Copy the **Connection Command** shown in the Studio UI (includes your API base URL + Owner Agent Token), OR run:
   ```powershell
   $env:USMAN_API_BASE="https://lead-scraper-mxs5.vercel.app"   # or http://localhost:3000
   $env:USMAN_AGENT_TOKEN="<paste-token-from-studio-ui>"
   node agent.js
   ```
3. Chrome opens visibly on your desktop (`--user-data-dir=./chrome-profile`) so any sign-in / consent you approve stays saved.
4. Click **START RESEARCH** in the Studio UI. The agent processes each imported keyword sequentially, clicks listings gently (respecting Google Maps UI pacing), captures the **full canonical `/maps/place/...` URL**, and saves each record immediately.
5. If Google presents a sign-in or human verification check, the agent pauses cleanly (`CAPTCHA_PAUSED`) so you can inspect it directly in the visible Chrome window and resume safely.

---

## Business Contact Enrichment Agent (`enrichment-agent.js`)
Use this worker for **Master Owner -> Research Tools -> Business Contact Enrichment Studio** (designed for 30,003+ Google Maps business listing URLs):

```powershell
$env:USMAN_API_BASE="https://lead-scraper-mxs5.vercel.app"
$env:USMAN_ENRICH_TOKEN="<paste-token-from-business-enrichment-studio>"
node enrichment-agent.js
```

- Uses a dedicated Chrome profile (`./chrome-profile-enrich`) so it will not collide with `agent.js`.
- Extracts Business Name, Phone, Official Website, Address, City/State/Country, and Category from Google Maps, then crawls each official website + Contact/About pages cleanly (respecting `robots.txt` and stopping on blocks/CAPTCHA) with real DNS MX verification and instant Neon database checkpointing.
