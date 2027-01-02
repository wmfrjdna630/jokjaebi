# Domain B: Security Audit & Threat Modeling

Evaluate realistic, exploitable security risks grounded in `01-context-dossier.md` and actual repository code. Prefer concrete attack paths and real user harm over generic checklist dumps.

## 1. Repository-Grounded Threat Model

Before scanning individual controls, establish three boundaries:

1. **High-Value Assets (C / I / A)**: Credentials/tokens/keys, PII, financial or integrity-critical records, tenant data, configuration/secrets, availability-critical services.
2. **Attacker Model**:
   - **Capabilities**: Realistic attacker positions based on exposure (anonymous internet user, authenticated regular user trying to access another user's data, malicious link/page attacker for XSS/CSRF, compromised local device or adjacent app on mobile).
   - **Non-Capabilities**: Explicitly list what an attacker cannot plausibly do in this product's real deployment so severity is not inflated.
3. **Top Abuse Paths**: Enumerate 3–8 concrete multi-step sequences (`Attacker Goal → Entry Point → Missing/Broken Control → Impacted Asset`) anchored to `nothing found` items and trust boundaries from Phase 1.

## 2. Applicable Standards Calibration

Apply **only** the standard(s) matching the project type; mark non-applicable standards `제외(N/A)` in the plan and report.

### 2.1 Web & API — OWASP ASVS v5.0 (Target L1 Baseline + L2 Standard for User-Data Apps)
Check applicable areas systematically:
- **Access Control (V4)**: Every protected endpoint/action enforces authentication AND resource-level authorization (object ownership / tenant isolation — IDOR/BOLA, function-level privilege escalation, mass assignment). Check route registration and middleware ordering, not just handler bodies.
- **Authentication, Sessions & Tokens (V6, V9, V10)**: Password hashing (Argon2/bcrypt/scrypt, never plain/MD5/SHA1), brute-force/rate limiting on login/OTP/reset, secure session/JWT verification (signature algorithm pinning, `exp`/`aud`/`iss` checks, revocation/logout invalidation), OAuth/OIDC `state`/PKCE/redirect URI exact allowlist.
- **Encoding, Validation & Injection (V1, V2, V3, V5)**: SQL/NoSQL/ORM injection (parameterized queries), OS command injection (`shell=True`/string concat), SSRF (URL allowlist + blocking private/metadata IPs), path traversal, unsafe deserialization, XSS (untrusted data into `innerHTML`/`dangerouslySetInnerHTML`/templates/`javascript:` URLs), CSRF (cookie-authenticated state changes, CORS wildcard + credentials).
- **Data Protection, Logs & Secrets (V7, V8)**: No hardcoded API keys/secrets in source or client bundles; PII/tokens/passwords excluded from logs, error stacks, URL query strings, and unsafe `localStorage`; safe error responses (no internal stack/SQL leaks).
- **Files, API & Config (V12, V13, V14)**: Upload MIME/size/path/execution restrictions, webhook signature verification, dependency CVEs (inspect lockfiles/manifests), debug endpoints/admin flags disabled in production builds.

### 2.2 Mobile (Android / iOS) — OWASP MASVS v2.1 (Skip on Non-Mobile Apps)
- **MASVS-STORAGE**: No plaintext tokens/credentials/PII in `SharedPreferences`, SQLite/Room, external storage, clipboard, caches, screenshots, or backup (`android:allowBackup`, backup rules). Use Android Keystore / EncryptedSharedPreferences / iOS Keychain.
- **MASVS-CRYPTO**: Modern AEAD/authenticated crypto (AES-GCM), no hardcoded keys/IVs, cryptographically secure RNG (`SecureRandom`).
- **MASVS-AUTH**: Server-side session/token verification (never client-only auth checks), biometric auth tied to CryptoObject where sensitive, proper logout token wipe.
- **MASVS-NETWORK**: HTTPS enforced (`usesCleartextTraffic="false"` in prod, `network_security_config`), no trusting all certificates or disabling hostname verification.
- **MASVS-PLATFORM**: Exported Activities/Services/Receivers/Providers (`android:exported`) protected with permissions or unexported; deep-link/Intent URI validation; WebView hardening (`setJavaScriptEnabled`, `addJavascriptInterface`, file access, URL allowlisting).
- **MASVS-CODE**: Debuggable disabled in release (`android:debuggable`), input validation across IPC/UI, up-to-date dependencies.
- **MASVS-PRIVACY**: Minimal permissions, no unintended PII in `logcat`, analytics, or crash reports.
- **MASVS-RESILIENCE**: Assess proportionally to app risk (e.g., minify/obfuscation in release, tamper considerations for financial apps; do not over-flag on low-risk local utilities).

## 3. Mandatory Assessment Tuple (Per Candidate Finding)

Record every security candidate in `03-findings-ledger.jsonl` with this tuple before accepting it:
- **Source**: Where untrusted/attacker-controlled input originates (or who can read an exposed secret).
- **Control**: The expected guard/validator/authz check—and why it is missing or bypassable.
- **Sink**: The sensitive operation, data read/write, execution, or exposure point.
- **Reachable Path**: Exact file:line call chain connecting source → control gap → sink.
- **Boundary**: Product surface (runtime vs dev/CI) and trust boundary crossed.
- **Counterevidence**: Strongest evidence found that might block or limit the attack (middleware, framework auto-escaping, DB constraints, CSP, upstream gateway).
- **Proof Gap**: Missing runtime/deployment/config facts that prevent full confirmation.

## 4. Security Hygiene & False-Positive Guardrails

- **Always redact secrets**: Never print raw API keys, tokens, or passwords in ledgers or reports—report only the file, line, variable name, and exposure scope.
- **Local-dev TLS/HSTS guard**: Do **not** flag missing TLS, `http://localhost`, missing `Secure` cookie flag in local-dev config, or absent HSTS as vulnerabilities unless production configuration explicitly disables HTTPS or allows insecure transport.
- **Avoid theoretical-only inflation**: If a finding requires privileged-only, developer-only, or self-only exploitation (e.g., self-XSS with no victim path) with no privilege escalation, suppress it or downgrade honestly with exact rationale.
- **Verify exposed secrets by reachability**: For secrets committed in code or shipped in client bundles, evaluate who can read the artifact and what access the credential grants.
