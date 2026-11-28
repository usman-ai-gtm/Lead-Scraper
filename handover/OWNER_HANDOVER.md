# USMAN AI GTM — Master Owner Operational Manual

## Overview

As the Owner or Administrator of USMAN AI GTM, you hold complete control over customer accounts, pricing models, manual payment approvals, system API providers, and platform settings through the Owner Control Suite (`/app/admin/*`).

---

## 1. Accessing Owner Controls

1. Sign in to the platform with an administrative account (`role = 'SUPER_ADMIN'` or `'ADMIN'`).
2. Navigate to the Admin dropdown or visit `/app/admin/users`.
3. Key Owner Navigation:
   - **User & Subscription Management:** `/app/admin/users`
   - **Free Google Preview Accounts:** `/app/admin/free-preview`
   - **Payment Verification & Submissions:** `/app/admin/payments`
   - **System API Providers & Keys:** `/app/admin/providers`
   - **Platform & WhatsApp Settings:** `/app/admin/settings`
   - **Security Audit Logs:** `/app/admin/audit`

---

## 2. Managing Customer Accounts & Plans

### Provisioning a New Paid Client
1. Navigate to `/app/admin/users` and click **Create User Account**.
2. Enter the customer's Name, Email, and temporary Password.
3. Select their Plan Tier:
   - **Starter:** 200 leads/month, standard features.
   - **Professional:** 1,000 leads/month, cold email assistant.
   - **Agency / Lifetime:** Unlimited leads, AI Lead Research agent, priority support.
   - **Custom Plan:** Define custom price (USD or PKR), lead quota, and duration in days.
4. Click **Create & Copy Credentials**. Send the credentials securely to the client.

### Password Reset & Account Lock
- **Reset Password:** Set a new password on demand. Checking `Must change password on next login` forces the user to choose their own secret upon signing in.
- **Lock / Suspend Account:** Toggle **Account Status** to `Suspended` to immediately revoke all session access without deleting user data.

---

## 3. Manual Payment Approval Workflow (Pakistan & International)

The platform supports offline and manual payment methods (Easypaisa, JazzCash, Bank Wire, USDT/Crypto):

1. When a client submits payment proof (transaction ID or receipt screenshot), a pending record appears in `/app/admin/payments`.
2. Review the submitted receipt:
   - Verify transaction ID against your bank or mobile wallet SMS alert.
3. **Approve Payment:**
   - Click **Verify & Activate**.
   - Select the target plan and subscription duration (e.g., 30 days, 1 year, Lifetime).
   - The user account is instantly upgraded to `ACTIVE` and their lead quota is applied.
4. **Reject Payment:**
   - Click **Reject** and provide a reason (e.g., "Invalid transaction ID", "Payment not reflected").

---

## 4. Free Google Preview Account Governance

Users signing in via Google without an active subscription are placed in the **Google Free Preview** pool:
- They can explore dashboard navigation and view demo capabilities without consuming paid search resources.
- In `/app/admin/free-preview`, the Owner can:
  - Convert any preview user into a full customer in one click.
  - Grant temporary lead credits (e.g., 10 test leads) for trial evaluation.
  - Prune dormant preview accounts.

---

## 5. System API Key Monitoring & Provider Health

Navigate to `/app/admin/providers`:
- **Serper API:** Tests connectivity and displays live credit balance. If credits expire, the system notifies users with `PROVIDER_QUOTA_EXHAUSTED` rather than failing silently.
- **Gemini Intelligence:** Tests latency and confirms model connectivity (`gemini-3.5-flash-lite`).
- **Free Sources:** Displays status for GLEIF registry and OpenStreetMap Nominatim.
