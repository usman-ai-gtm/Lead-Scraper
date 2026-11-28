# USMAN AI GTM — Environment Variable Configuration Guide

## Overview

All system secrets and environment variables are managed securely on the server side. Never commit live credentials or `.env` files to git.

---

## 1. Master Environment Variables Specification

| Key | Sensitivity | Required | Description & Format |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | **HIGH** | Yes | Neon PostgreSQL pooled connection string (`postgresql://<user>:<pwd>@<host>/<db>?sslmode=require`) |
| `JWT_SECRET` | **HIGH** | Yes | 64-character random string used to sign HMAC-SHA256 user authentication tokens |
| `GEMINI_API_KEY` | **HIGH** | Yes | Google AI Studio API key (`AIzaSy...`) for Gemini 3.5 Flash NLP & email generation |
| `SERPER_API_KEY` | **HIGH** | Yes | Serper.dev API key (`...`) for real-time Google Search and Google Maps Places crawling |
| `NEXT_PUBLIC_APP_URL` | LOW | Yes | Canonical public URL of the application (e.g., `https://lead-scraper-mxs5.vercel.app`) |
| `GOOGLE_CLIENT_ID` | MEDIUM | Optional | Google OAuth 2.0 Client ID for Google Single Sign-On and Gmail integration |
| `GOOGLE_CLIENT_SECRET` | **HIGH** | Optional | Google OAuth 2.0 Client Secret |
| `ENCRYPTION_SECRET` | **HIGH** | Yes | 32-byte hex string (64 characters) used for AES-256-GCM encryption of stored Gmail tokens |
| `ADMIN_SECRET_KEY` | **HIGH** | Optional | Fallback secret for administrative scripts and direct database maintenance |

---

## 2. Generating Secure Cryptographic Secrets

Use Node.js to generate cryptographically random keys on your local machine:

```bash
# Generate 64-char JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Generate 32-byte ENCRYPTION_SECRET (64 hex characters)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 3. Obtaining Third-Party API Keys

### A. Google Gemini API Key
1. Go to [Google AI Studio](https://aistudio.google.com/).
2. Click **Get API key** -> **Create API key in new project**.
3. Copy the key and assign it to `GEMINI_API_KEY` in Vercel.
4. *Cost:* Very generous free tier; fractions of a cent per thousand tokens thereafter.

### B. Serper API Key (Google Search & Maps)
1. Go to [Serper.dev](https://serper.dev/) and sign up.
2. Under **API Key**, copy your active key.
3. *Quota Note:* Serper provides 2,500 free queries on sign-up. To ensure zero search interruption, recharge credits ($50 for 50,000 searches = $0.001 per search).

### C. Google OAuth 2.0 Credentials (Gmail & Login)
1. Go to [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project (e.g., `usman-ai-gtm`).
3. Under **APIs & Services -> Credentials**, click **Create Credentials -> OAuth client ID**.
4. Application Type: **Web application**.
5. Authorized JavaScript origins: `https://<your-domain>`
6. Authorized redirect URIs: `https://<your-domain>/api/auth/google/callback`
7. Copy `Client ID` and `Client Secret` to Vercel environment variables.
