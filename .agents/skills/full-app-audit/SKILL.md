---
name: full-app-audit
description: >-
  Conducts a comprehensive pre-release quality audit covering system understanding,
  spec compliance, security (OWASP ASVS/MASVS), business logic, UI/UX accessibility,
  performance, reliability, and isolated runtime verification. Use when asked to audit
  an app or web service before release, run 종합 품질 검증, 출시 전 검증, or multi-domain QA.
  Don't use for single-file code review, quick bug fixes, formatting, or style nitpicks.
license: MIT
metadata:
  version: "1.0.0"
  compatibility: "OpenAI Codex, Google Antigravity (Gemini), Agent Skills standard"
---

# Full-App Pre-Release Quality Audit

Systematically understand an application's architecture and business rules first, then uncover, verify, and report user-impacting defects across security, logic, UX, performance, and reliability.

## Operating Modes

- **Full Release Audit (default)**: Execute Phases 0–7 across every applicable domain (A–E).
- **Scoped Audit**: If the user narrows the target (e.g., "보안과 결제 로직만 점검"), build Phase 1 context for the scoped surface and its dependencies, mark out-of-scope domains `제외(사용자 범위 지정)` in Phase 2, and audit only the selected domains.

## Non-Negotiable Rules

1. **Read-Only Audit Until Approval (Phase 7 Gate)**: Never modify product source code, deploy, or alter operational data during Phases 0–6. Write only to the isolated audit run directory (`.audit-runs/<run-id>/`). Product edits begin **only** after explicit user approval of the final report.
2. **Strict Environment Isolation**: Never execute destructive, fuzzing, auth-bypass, or mutation tests against production servers, real user accounts, or real user data. Use local/staging isolated test environments and synthetic data only. Redact any discovered secrets/tokens in all notes and reports.
3. **Separate Understanding From Bug Hunting**: Phase 1 records facts, invariants, unverified assumptions (`nothing found`), and open questions—no severity ratings, exploits, or fixes.
4. **Evidence Before Claims (Iron Law)**: Never mark a defect `재현 확인` without freshly executed runtime/test evidence. Never mark an untestable area as passed; mark it `미검증` with the exact missing tool/environment reason.
5. **No Forced Checks & No Style Noise**: Skip irrelevant domains (e.g., Android MASVS on a pure web app) and record the exclusion rationale. Never report code style preferences, subjective typography/copy tastes, or unrealistic preconditions as product bugs.
6. **Progressive Disclosure & Single-Pass Read Budget**: Never bulk-read `references/` upfront. Load **only** the reference and template required for the current phase or applicable domain (batching a phase's reference + template in one turn when starting that phase to save turns). Record reviewed files in `state.json` so resumed sessions and later phases do not re-read unchanged files unnecessarily.

## Audit Workspace & Session Resume

Persist all work artifacts outside product source under `.audit-runs/<YYYYMMDD>-<scope>/` (add `.audit-runs/` to `.gitignore` or keep untracked):

- `state.json` — current phase, domain statuses (`pending|in_progress|done|na|unverified`), tool capabilities, and `reviewed_files` index.
- `01-context-dossier.md` — reusable system map, data flows, trust boundaries, invariants, `nothing found` list, spec compliance matrix.
- `02-audit-plan.md` — risk-ranked features, applicable/excluded(N/A) domains, shared runtime QA inventory.
- `03-findings-ledger.jsonl` — append-only candidate findings (one JSON object per line) tracking status lifecycle.
- `evidence/` — screenshots, command outputs, logs, traces, UI-tree/DOM dumps.
- `06-final-report.md` — consolidated release-readiness report.

**Resuming an existing audit**: Check for an existing `.audit-runs/*/state.json` first. If resuming, read **only** `state.json`, `01-context-dossier.md`, `02-audit-plan.md`, and unresolved entries in `03-findings-ledger.jsonl`, then continue from the first incomplete phase without re-analyzing unchanged files.

## 7-Phase Execution Procedure

### Phase 0: Preflight, Isolation Check & Tool Probing
1. Initialize or resume `.audit-runs/<run-id>/` using [templates/audit-state.json](templates/audit-state.json) (or optional `scripts/audit_state.py init --help`).
2. Verify target isolation (local/test build, synthetic data, no prod credentials/URLs).
3. Probe available tools without failing the audit: unit/integration test runner, browser automation (`playwright-cli`, project Playwright, or platform browser tool), Android (`adb`, booted emulator). Record exact availability in `state.json`.

### Phase 1: Project & Requirements Understanding (*Pure Context*)
- Load [references/01-context-and-spec.md](references/01-context-and-spec.md) and [templates/context-dossier.md](templates/context-dossier.md).
- Map stack, dependencies, runtime vs CI/dev/test boundaries, primary user journeys, FE↔BE↔DB↔external API data flows, auth/authz, storage/sync, and core invariants.
- Follow callees and upstream middleware instead of trusting function names. Record unenforced assumptions uniformly as `nothing found` and gaps as `Open Questions`.
- If specification/requirement docs exist, build the 6-state spec-to-code compliance matrix plus reverse undocumented behavior list; if absent, record why skipped.
- Save `01-context-dossier.md` and update `state.json`. **Do not hunt for bugs or assign severities yet.**

### Phase 2: Feature Inventory & Risk-Based Audit Plan
- Load [templates/audit-plan.md](templates/audit-plan.md).
- Enumerate user-facing features and rank by user-harm risk (`P0`–`P3`).
- Determine applicable vs excluded (`제외(N/A)`) domains and standards (Web → OWASP ASVS v5.0, Mobile → OWASP MASVS v2.1) with explicit reasons.
- Build a **Shared Runtime QA Inventory** covering critical happy paths, negative/fault paths, viewport/visual checks, and exploratory UX scenarios.
- If critical context assumptions (exposure, tenancy, data sensitivity) materially alter severity and cannot be verified from the repo, ask 1–3 concise questions; if unanswered or unattended, document assumptions explicitly and proceed.
- Save `02-audit-plan.md` and update `state.json`.

### Phase 3: Domain Static Analysis & Automated Tests
Work through **only applicable** domains, loading one reference at a time and consulting `01-context-dossier.md` before opening source files:
- **Domain B (Security)**: Load [references/02-security-audit.md](references/02-security-audit.md).
- **Domain C (Logic & Tests)**: Load [references/03-logic-and-testing.md](references/03-logic-and-testing.md).
- **Domain D (Static UI/UX & A11y)**: Load [references/04-ux-and-accessibility.md](references/04-ux-and-accessibility.md).
- **Domain E (Performance & Reliability)**: Load [references/05-performance-reliability.md](references/05-performance-reliability.md).

Run existing project test suites (never install new dependencies without explicit user approval). Append each candidate finding to `03-findings-ledger.jsonl` with exact `file:line`, concrete evidence, and initial status (`코드 근거 확인` or `의심`).

### Phase 4: Isolated Runtime Verification
- Load [references/06-runtime-verification.md](references/06-runtime-verification.md) (and [references/platform-adapters.md](references/platform-adapters.md) only if using platform-specific browser/subagent accelerators).
- Execute live verification in an isolated test environment:
  - **Web**: Functional QA + separate Visual/Viewport QA + network error/offline checks + exploratory UX pass.
  - **Android**: Booted emulator only (`adb` + UI-tree coordinate picking + `screencap` + `logcat` + optional `gfxinfo`/`meminfo`).
  - **Backend/API/CLI**: Direct isolated requests/commands for boundary inputs, duplicate calls, authorization isolation, and error recovery.
- Save raw artifacts under `evidence/`. If a runtime environment/tool is unavailable, record affected checks as `미검증`—never fabricate runtime passes.

### Phase 5: Reproduction, Independent Refutation & Deduplication
- Load [references/07-triage-and-evidence.md](references/07-triage-and-evidence.md).
- For every candidate in `03-findings-ledger.jsonl`:
  1. Attempt reproduction where runtime is available; verify fresh output before assigning `재현 확인`.
  2. Run an **Independent Refutation Pass**: actively search for upstream middleware, framework defaults, sanitizers, or unrealistic preconditions that defeat the finding. Mark disproved items `refuted` (excluded from final report).
  3. **Deduplicate by root cause** while preserving all distinct entry points and affected locations inside the surviving finding.
  4. **Purge noise**: drop code style nitpicks, subjective design tastes, and local-dev-only false positives (e.g., localhost HTTP).
  5. Lock final status (`재현 확인` | `코드 근거 확인` | `의심` | `미검증`), severity, and priority.

### Phase 6: Consolidated Release-Readiness Report
- Load [templates/finding-record.md](templates/finding-record.md) and [templates/final-report.md](templates/final-report.md).
- Write `06-final-report.md` containing: Executive Summary & Verdict (`Go` / `Conditional Go` / `No-Go`), Release-Blocking Critical Defects, Priority-Sorted Remediation List, Full Findings (all 9 required fields), Audit Scope, Excluded (`N/A`) Areas with Rationale, and Unverified (`미검증`) Areas.
- Validate completeness (all 9 fields per finding, no duplicate root causes, zero redacted-secret leaks, honest `미검증` disclosures). Update `state.json` to `awaiting_approval`.

### Phase 7: User Approval Gate (Hard Stop)
- Present `06-final-report.md` and **STOP**. Ask the user which findings they approve for remediation.
- **Only after explicit approval**: fix approved items one root cause at a time, write/verify Red-Green regression tests where feasible, and provide fresh verification command output for every claimed fix.

## On-Demand Reference & Template Routing

| Need | File (load only when active) |
|---|---|
| Phase 1 system/spec understanding | [references/01-context-and-spec.md](references/01-context-and-spec.md), [templates/context-dossier.md](templates/context-dossier.md) |
| Phase 2 risk plan & QA inventory | [templates/audit-plan.md](templates/audit-plan.md) |
| Domain B security (ASVS/MASVS) | [references/02-security-audit.md](references/02-security-audit.md) |
| Domain C logic, concurrency, PBT | [references/03-logic-and-testing.md](references/03-logic-and-testing.md) |
| Domain D UX, accessibility, exploratory | [references/04-ux-and-accessibility.md](references/04-ux-and-accessibility.md) |
| Domain E performance & reliability | [references/05-performance-reliability.md](references/05-performance-reliability.md) |
| Phase 4 Web/Android/API runtime | [references/06-runtime-verification.md](references/06-runtime-verification.md) |
| Phase 5 refutation, status, dedupe | [references/07-triage-and-evidence.md](references/07-triage-and-evidence.md) |
| Phase 6 finding & report templates | [templates/finding-record.md](templates/finding-record.md), [templates/final-report.md](templates/final-report.md) |
| Codex / Antigravity optional helpers | [references/platform-adapters.md](references/platform-adapters.md) |

## Optional Helper Scripts (Never Mandatory)

Run with `--help` first instead of reading source. If Python 3 is unavailable, execute the equivalent file/shell steps directly without blocking:
- `scripts/audit_state.py` — Initialize `.audit-runs/`, update checkpoints, track reviewed files, validate ledger/report completeness.
- `scripts/android_ui_helper.py` — UTF-8-safe Android `uiautomator` XML summarizer and `bounds` center-coordinate picker.
