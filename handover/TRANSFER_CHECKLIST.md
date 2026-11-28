# USMAN AI GTM — Commercial Ownership Transfer Checklist

## Overview

This checklist guides both the Seller and the Buyer through a seamless, zero-downtime transition of USMAN AI GTM, covering code repositories, database access, hosting, and API accounts.

---

## Phase 1: Preparation & Escrow (Prior to Handover)

- [ ] Agree on commercial valuation (e.g., PKR 200,000 – PKR 300,000 or USD equivalent).
- [ ] Determine payment method (Bank Wire, Payoneer, USDT/Crypto, or Escrow service).
- [ ] Sign simple Software Asset Purchase Agreement (IP transfer agreement).
- [ ] Create a fresh full database backup (`pg_dump`) and store securely.

---

## Phase 2: Technical Asset Transfer

### 1. GitHub Code Repository Transfer
- [ ] In GitHub (`usman-ai-gtm/Lead-Scraper`), go to **Settings -> Danger Zone -> Transfer ownership**.
- [ ] Enter the Buyer's GitHub username or organization name.
- [ ] The Buyer accepts the repository transfer via email invitation.

### 2. Neon Database Project Transfer
- [ ] In the Neon Console ([neon.tech](https://neon.tech)), navigate to **Project Settings -> Organization / Members**.
- [ ] Invite the Buyer's email as **Admin / Owner**.
- [ ] Once accepted, remove the Seller's account from the project, or provide the Buyer with a fresh connection string.

### 3. Vercel Hosting Transfer
- [ ] In Vercel ([vercel.com](https://vercel.com)), go to **Project Settings -> Transfer Project**.
- [ ] Enter the Buyer's Vercel account or Team slug.
- [ ] Transfer completes instantly without dropping live site traffic.

### 4. Custom Domain & DNS Transition
- [ ] Update DNS records to point to the Buyer's Vercel project.
- [ ] Transfer domain registrar ownership (Namecheap / GoDaddy) if domain is included in sale.

---

## Phase 3: Credentials Rotation & Final Verification

- [ ] Generate new `JWT_SECRET` and `ENCRYPTION_SECRET`.
- [ ] The Buyer creates their own [Serper.dev](https://serper.dev) account and inputs their API key.
- [ ] The Buyer inputs their own [Google AI Studio](https://aistudio.google.com) key for Gemini.
- [ ] Log in as Master Owner and update administrative email/password.
- [ ] Verify existing customer accounts (16 users, 29 leads, payment settings) remain intact.
- [ ] Buyer signs off on transfer completion.
