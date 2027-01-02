# Phase 5: Verification Gate, Independent Refutation & Deduplication

Convert raw candidate observations from `03-findings-ledger.jsonl` into high-precision, zero-noise, evidence-backed findings ready for `06-final-report.md`.

## 1. The Verification Iron Law

> **No completion, pass, or reproduction claim without fresh, directly observed execution evidence.**

Before assigning `재현 확인` or declaring a test/check passed, execute the 5-step Gate:
1. **IDENTIFY**: Which exact command, test, or live interaction proves this claim?
2. **RUN**: Execute it completely in the current isolated environment.
3. **READ**: Inspect the full output, exit code, logs, or screenshot.
4. **VERIFY**: Does the observed output actually confirm the claim?
5. **CLAIM**: Only then record the verified status with the exact artifact/output attached.

**Forbidden Red-Flag Phrases**: `"should fail"`, `"probably vulnerable"`, `"seems broken"`, `"looks fine"`, `"assumed to pass"`. Replace every hedge with either direct evidence or an explicit `의심`/`미검증` label + `Proof Gap`.

## 2. Strict 4-State Status Taxonomy

| Status | Strict Criteria | Required Evidence |
|---|---|---|
| **`재현 확인`** (Reproduced) | Failure or defect was directly triggered and observed in a test suite, browser, emulator, or isolated runtime during this audit. | Exact reproduction steps + fresh command/test output, error log, trace, or screenshot path (`evidence/...`). |
| **`코드 근거 확인`** (Code-Verified) | Runtime reproduction was not run (or blocked by env), **AND** full static chain (`source → missing/broken control → sink` or invariant violation) is confirmed line-by-line with no defeating counterevidence. | Exact `file:line` across callers/callees + explicit note on counterevidence checked and why runtime was not run. |
| **`의심`** (Suspected) | Concrete code/config signal exists, **BUT** exploitability or user impact depends on unverified runtime/deployment/external config (`Proof Gap`). | Exact `file:line` + explicit `Proof Gap` describing what must be true for impact to materialize. |
| **`미검증`** (Unverified) | Check or scenario could not be executed due to missing tools, environment, emulator, credentials, or permissions. | Missing prerequisite + exact verification steps needed later. Never reported as passed. |

## 3. Independent Refutation Pass (Eliminate Confirmation Bias)

Treat every candidate finding skeptically—assume you might be wrong and actively try to **disprove** it before keeping it:
1. **Upstream Controls**: Does an auth middleware, router guard, schema validator, ORM parameterization, React/template auto-escaper, DB constraint, or gateway already block this path?
2. **Caller Reachability**: Can a real in-scope user or realistic attacker actually reach this function with the required inputs?
3. **Spec Grounding**: Does this truly violate a user expectation, spec rule, or safety invariant—or is it intentional documented behavior?
4. **Environment Context**: Is this a local-dev-only setting (e.g., localhost HTTP, test fixture, sample seed) mistakenly treated as production runtime?
5. **Impact Reality**: Does it cause real harm/inconvenience to users, or is it self-only / privileged-only non-escalation / cosmetic preference?

If any counterevidence defeats the claim, mark the ledger entry `refuted` with the disproving `file:line` and **exclude it from the final report**.

## 4. Root-Cause Deduplication Rules

- **Merge shared root causes**: If multiple symptoms or endpoints fail because of the exact same root defect (e.g., one shared validation helper or missing auth middleware on a router group), report **1 consolidated finding** rather than inflating counts.
- **Preserve distinct entry points**: Never collapse two findings just because they share a similar title or sink if they have distinct triggers or require separate fixes. When merging, list **every affected location and distinct trigger path** inside the surviving finding so nothing is lost during remediation.

## 5. Severity, Priority & Release Verdict Calibration

| Severity | Priority | Calibration Criteria (Adjust by Likelihood × User Harm) |
|---|---|---|
| **Critical** | **P0 (출시 차단)** | Exploitable auth/authz bypass, cross-user data leak, RCE/injection/stored XSS, exposed production secret, irreversible user data loss/corruption, payment/balance integrity failure, or crash blocking primary user journey. |
| **High** | **P1 (출시 전 필수)** | Serious security gap with preconditions, major business-logic defect on common flows, broken core flow on mobile/keyboard accessibility blocker, severe memory leak/freeze/unrecoverable error state. |
| **Medium** | **P2 (조기 개선)** | Edge-case logic/date/concurrency bug, partial spec divergence with moderate consequence, meaningful UX friction/confusing error recovery, noticeable performance degradation under moderate data volume. |
| **Low** | **P3 (백로그)** | Minor usability or resilience gap with easy workaround, low-sensitivity info leak, `stronger-than-spec` undocumented constraint, or documentation-only drift (explicitly label as doc fix). |

### Release Readiness Verdict
- **`No-Go (출시 보류)`**: ≥ 1 `P0 (Critical)` finding (reproduced or code-verified), OR critical core paths are completely `미검증` with high release risk.
- **`Conditional Go (조건부 출시)`**: 0 `P0` findings, but `P1` issues or important `미검증` runtime areas exist that need targeted signoff/mitigation.
- **`Go (출시 가능)`**: 0 `P0`/`P1` defects and all critical P0 journeys verified with evidence.

## 6. Post-Approval Remediation Discipline (Phase 7 Only)

Only after explicit user approval of report items:
1. Fix **one root cause at a time** (trace to the source; do not patch symptoms or bundle unrelated refactors).
2. Add or run a failing regression test first where feasible, confirm it fails before the fix and passes after (**Red-Green**), and capture fresh output.
3. If **3 fix attempts fail** on the same issue, STOP and consult the user about the underlying architecture instead of guessing a 4th patch.
