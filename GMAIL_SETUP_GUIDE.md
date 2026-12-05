# Gmail OAuth Setup Guide

Gmail sending requires explicit Google OAuth consent with `gmail.send` scope (signing into the SaaS with Google alone does NOT grant Gmail sending permission).

1. **Google Cloud Console**:
   - Create an OAuth 2.0 Web Application Client ID.
   - Add Authorized Redirect URI: `https://<your-domain>/api/integrations/gmail/callback`.
   - Enable the **Gmail API** in Google Cloud APIs & Services.
2. **Environment Variables (Server-Side Only)**:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI`
3. **Connecting Accounts (`/app/accounts`)**:
   - Click **Connect Gmail Account** -> authorizes via Google OAuth consent screen (`offline` access for refresh tokens).
   - Tokens are encrypted with AES-256-CBC and stored per `workspace_id` in `email_accounts`.
   - Daily quota limits follow plan entitlements (`BASIC`: 10/day, `LIFETIME`: up to 500/day Google safety cap).
