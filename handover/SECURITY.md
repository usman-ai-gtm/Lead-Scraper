# USMAN AI GTM — Security, Privacy & Tenant Isolation Architecture

## Security Principles

USMAN AI GTM is engineered with defense-in-depth principles to protect customer data, authentication credentials, and third-party API keys against unauthorized access or cross-tenant leakage.

---

## 1. Password Hashing & Secret Storage

- **PBKDF2 Password Hashing:** User passwords are never stored in plaintext. They are hashed using PBKDF2 with HMAC-SHA512, 10,000 iterations, and a unique 64-byte cryptographic salt per user.
- **HMAC-SHA256 JWT:** Authentication tokens are signed with a server-side `JWT_SECRET`. Tokens include expiration timestamps and a `session_version` integer.
- **Instant Global Session Revocation:** When an administrator resets a user's password or locks an account, `users.session_version` is incremented. All existing JWT tokens issued under previous versions are immediately rejected.
- **Client Token Encryption:** OAuth refresh tokens for Google/Gmail are encrypted at rest using AES-256-GCM via the server-side `ENCRYPTION_SECRET`.

---

## 2. Multi-Tenant Workspace Isolation

Every customer account is bound to a single `workspace_id`. Cross-tenant data leakage is prevented at both the application and database query levels:

```sql
-- All data access queries enforce tenant boundaries:
SELECT * FROM leads WHERE workspace_id = $1 AND id = $2;
UPDATE crm_deals SET stage = $1 WHERE workspace_id = $2 AND id = $3;
DELETE FROM leads WHERE workspace_id = $1 AND id = $2;
```

- **Zero Cross-Workspace Visibility:** User A in Workspace 1077 cannot query, modify, or delete leads, deals, or profiles belonging to User B in Workspace 1182.
- **Administrative Separation:** Super Admin access requires explicit administrative credentials and is strictly segregated from normal client sessions.

---

## 3. Server-Side Secret Seclusion

- **Zero Client Exposure:** Third-party API keys (`GEMINI_API_KEY`, `SERPER_API_KEY`, `DATABASE_URL`) are strictly inaccessible to browser client bundles. All external API requests are proxied through serverless Next.js API routes.
- **Error Masking:** Database connection failures or third-party quota errors are caught server-side and returned as sanitized, user-friendly JSON messages, preventing stack trace or credential leakage.

---

## 4. Comprehensive Audit Trail

All critical security events are logged to the immutable `account_audit_logs` table:
- User login attempts (success and failure, auth method, IP address).
- Password changes and administrative password resets.
- Payment proof submissions and administrative approvals/rejections.
- Large-scale lead search and export activities.
- Provider credential modifications.
