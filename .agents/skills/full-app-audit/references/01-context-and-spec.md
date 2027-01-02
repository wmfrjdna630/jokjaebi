# Phase 1: Project Context Understanding & Spec Compliance

Build a complete, evidence-anchored mental model **before** searching for bugs. Understanding and hunting are deliberately separated so findings reflect real system behavior rather than isolated pattern matches.

## 1. Pure Context Rules (No Verdicts Yet)

- Describe **what the code actually does**, what it assumes, what it guarantees, and where data flows.
- Do **not** assign severities, write exploits, or propose fixes in `01-context-dossier.md`.
- Every architectural claim must cite a repository path (`file:line` or config key).
- Never hedge with `"probably"`, `"seems to"`, or `"should"`. Either inspect the code and cite the line, or record `"unclear; need to inspect <X>"` under **Open Questions**.

## 2. Orientation & Scope Separation

Read broadly first (manifests, entrypoints, routing tables, DB schemas, auth config, build files), then trace critical flows deeply:

1. **Stack & External Dependencies**: Languages, frameworks, runtime versions, databases, caches, queues, third-party APIs, SDKs, and auth providers.
2. **Runtime vs Non-Runtime Separation**: Clearly distinguish production runtime code from CI/build scripts, dev tooling, migrations, tests, and sample fixtures.
3. **User Scenarios & Entry Points**: Enumerate every external way in (HTTP/GraphQL/RPC routes, webhooks, message consumers, mobile Activities/deep links, CLI commands, scheduled jobs) and map each to real user journeys.
4. **Data Flow & Trust Boundaries**: Trace data across `Client/UI → API/Controller → Service/Domain → DB/Storage → External API`. For each trust boundary note:
   - Data types crossing (credentials, PII, money/quantities, untrusted user text, files)
   - Protocol/channel (HTTPS, IPC, WebView bridge, SQL, local storage)
   - Observed controls (authn, authz, schema validation, rate limiting, encryption)
5. **State & Sync Model**: Identify all persistent state (DB tables, caches, sessions, `localStorage`/cookies, Room/SQLite/SharedPreferences, offline queues) and which functions write to each.

## 3. Following Calls, Invariants & `nothing found`

Never infer behavior from a function's name (e.g., `validateUser()` or `safeParse()` may skip edge branches).

- **Follow callees and upstream wrappers**: Inspect middleware chains, route guards, decorators, base classes, interceptors, and helper callees along **all** branches (including error/fallback branches).
- **Record System Invariants**: State business/data rules that must always hold (e.g., balance ≥ 0, user A cannot read/mutate user B's records, one payment per order ID, server state matches client optimistic state).
- **Standardized `nothing found` Sentinel**: Whenever a function relies on a precondition (input range, caller role, tenant ownership, uniqueness, transaction boundary) and tracing callers + callees finds no enforcing check, record it verbatim with `establishedBy: nothing found`. Later audit phases harvest every `nothing found` entry directly.
- **Cross-Function Couplings**: Note pairs of handlers that touch the same persistent record/table without calling each other (prime sites for race conditions and invariant drift).

## 4. Specification-to-Code Compliance Matrix

Search for authoritative docs describing intended behavior: PRD/requirements docs, `SPEC.md`, API schemas (OpenAPI/GraphQL), `SECURITY.md`, `README.md` stated guarantees, or user-facing rules.

- **If no spec/requirements docs exist**: Record `"명세 문서 부재 — 명세 대조 제외(N/A)"` in `01-context-dossier.md` and do not invent requirements from the code.
- **If spec docs exist**: Extract individually checkable requirements (prioritizing core business rules, permissions, limits, calculations, error guarantees) and assign one of 6 verdicts:
  - `implemented`: Enforced across all reachable paths matching the requirement.
  - `partial`: Enforced on primary paths, missing or broken on edge/secondary paths (often highest risk).
  - `contradicted`: Code behaves opposite to the documented rule.
  - `stronger-than-spec`: Code enforces an undocumented restriction (fragile to future regressions).
  - `absent`: No implementation found. **Mandatory**: attach the exact search terms/files checked so `absent` is distinguishable from an incomplete search.
  - `undecidable`: Requirement is too vague or contradictory across documents to verify.
- **Reverse Check**: Note significant behaviors the code performs that no reviewed specification mentions (hidden admin routes, silent fallbacks, extra data collection, undocumented limits).
- **Consequence Focus**: Record the behavioral consequence of each gap, not mere wording differences.

## 5. Conservative Mermaid Diagram Rules

Keep the system diagram in `01-context-dossier.md` compact and renderer-safe:
- Use `flowchart LR` or `flowchart TD` with plain `-->` arrows only.
- Use simple alphanumeric/underscore IDs and quoted labels: `API["Backend API"]`.
- Avoid `style`, `title`, file paths, URLs, or brackets/quotes inside edge labels (`-->|HTTPS JSON|`).

## 6. Read-Cache Update

After writing `01-context-dossier.md`, record reviewed core files and summaries in `state.json` (`reviewed_files`) so Phases 3–5 do not re-read unchanged files unnecessarily.
