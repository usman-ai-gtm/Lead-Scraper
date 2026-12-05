# Security Review

1. **Authentication & Session Integrity**:
   - PBKDF2-SHA256 (100,000 iterations, random 16-byte per-user salt) password hashing (`lib/serverless-auth.ts`).
   - HS256 JWTs signed with `SECRET_KEY`; OAuth `state` signed with HMAC-SHA256 + 30-minute expiry (`signOAuthState` / `verifyOAuthState`).
2. **Master Owner Authorization (Backend Enforced)**:
   - Private Feature routes (`/api/admin/private-features/*`, `/api/owner-research/*`, `/api/admin/free-48h`) validate Master Owner role and grant flags server-side — never relying on hidden frontend menus alone.
3. **Multi-Tenant Workspace Isolation**:
   - Every workspace query (`/api/leads`, `/api/search-groups`, `/api/selections`, `/api/cold-campaigns`, `/api/signatures`, `/api/leads/[id]/crm`, `/api/analytics/dashboard`) scopes SQL `WHERE` clauses strictly by the verified user's authoritative `workspace_id`.
4. **Secret Protection & Sanitization**:
   - API keys and Gmail OAuth tokens are AES-256-CBC encrypted at rest; masked before display.
   - Excel/CSV exports sanitize leading `=`, `+`, `-`, `@` characters (`sanitizeSpreadsheetCell`) to block formula injection (CWE-1236).
   - Email signatures sanitize URLs (`http:`/`https:`/`mailto:` only) and HTML-escape untrusted inputs (`lib/signature-sanitizer.ts`).
5. **Atomic Quota Enforcement**:
   - 48-hour 10-lead/day entitlements use conditional SQL `UPDATE ... WHERE (window_used + $1) <= 10` to prevent concurrent request bypass.
