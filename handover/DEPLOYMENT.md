# USMAN AI GTM — Production Deployment Guide

## Overview

USMAN AI GTM is built to deploy effortlessly to **Vercel** with zero-downtime, continuous deployment from GitHub, and automated serverless scaling.

---

## 1. Prerequisites

Before deploying, ensure you have:
1. **GitHub Account** with administrative access to the repository (`usman-ai-gtm/Lead-Scraper`).
2. **Vercel Account** (Hobby or Pro tier at [vercel.com](https://vercel.com)).
3. **Neon PostgreSQL Database** (Free or Scale tier at [neon.tech](https://neon.tech)).
4. **Google Cloud Console Project** (for Google OAuth and Gmail API).
5. **Google AI Studio API Key** (for Gemini AI intelligence).
6. **Serper.dev Account & API Key** (for Google Search and Maps scraping).

---

## 2. Neon Database Provisioning

1. Sign in to [neon.tech](https://neon.tech) and create a project named `usman-ai-gtm-db`.
2. Select your preferred region (e.g., `us-east-1` or `eu-central-1` closest to your primary target market).
3. Copy the **Pooled Connection String** (format: `postgresql://user:password@ep-xyz-pooler.region.neon.tech/neondb?sslmode=require`).
4. Execute the initial database schema using the schema migration script:
   ```bash
   node scripts/migrate-neon.js
   ```
   *(See `handover/DATABASE.md` for full schema definition).*

---

## 3. Vercel Deployment Setup

### Step A: Connect Repository
1. In the Vercel Dashboard, click **Add New... -> Project**.
2. Select the GitHub repository `usman-ai-gtm/Lead-Scraper`.
3. Framework Preset: **Next.js** (automatically detected).
4. Root Directory: `./` (or `LUXURY DASHBOARD` depending on repository root structure).

### Step B: Configure Build & Development Settings
- **Build Command:** `npm run build`
- **Output Directory:** `.next`
- **Install Command:** `npm install`
- **Node.js Version:** `20.x` (Recommended)

### Step C: Configure Environment Variables
Add all required environment variables in Vercel **Project Settings -> Environment Variables**:

| Variable Name | Environment | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | Production, Preview | Neon PostgreSQL connection string (`?sslmode=require`) |
| `JWT_SECRET` | Production, Preview | High-entropy 64-char string for HMAC signing |
| `GEMINI_API_KEY` | Production, Preview | Google AI Studio API key for Gemini 3.5 Flash |
| `SERPER_API_KEY` | Production, Preview | Serper.dev API key for Google SERP & Maps scraping |
| `NEXT_PUBLIC_APP_URL` | Production, Preview | Full production domain (e.g., `https://lead-scraper-mxs5.vercel.app`) |
| `GOOGLE_CLIENT_ID` | Production, Preview | Google Cloud OAuth 2.0 Web Client ID |
| `GOOGLE_CLIENT_SECRET`| Production, Preview | Google Cloud OAuth 2.0 Web Client Secret |
| `ENCRYPTION_SECRET` | Production, Preview | 32-byte hex key for encrypting stored OAuth refresh tokens |

*(Refer to `handover/ENVIRONMENT_SETUP.md` for complete variable specifications).*

---

## 4. Triggering Deployment & Verification

1. Click **Deploy**. Vercel will run `next build`, compile 67 serverless routes, and deploy edge functions.
2. Verify build output: Ensure all 67 routes show `λ (Server)` or `○ (Static)` with zero compilation errors.
3. Test Live Healthcheck:
   ```bash
   curl -I https://<your-vercel-domain>/api/health
   # Expected: HTTP/2 200 OK
   ```
4. Test Database Connection:
   ```bash
   curl -I https://<your-vercel-domain>/api/providers/2/test
   # Tests Gemini intelligence endpoint
   ```

---

## 5. Custom Domain Configuration

1. In Vercel, navigate to **Settings -> Domains**.
2. Enter your custom domain (e.g., `app.usmanai.com` or `usmangtm.com`).
3. Add the required DNS records in your domain registrar (e.g., Namecheap, Cloudflare, GoDaddy):
   - **Type A:** `76.76.21.21`
   - **Type CNAME:** `cname.vercel-dns.com`
4. Update `NEXT_PUBLIC_APP_URL` in Vercel Environment Variables to match your custom domain.
5. In Google Cloud Console, add `https://<your-custom-domain>/api/auth/google/callback` to **Authorized redirect URIs**.
