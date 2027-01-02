# Domain C: Functional & Business Logic Verification

Focus on defects that corrupt user data, break core workflows, violate business invariants, or silently fail under realistic edge conditions. Use `01-context-dossier.md` (especially invariants, `nothing found` items, and spec divergences) as your starting queue.

## 1. Happy Paths vs. Sad & Edge Paths

For every P0/P1 feature in `02-audit-plan.md`, trace both nominal and failure branches end to end:
- **Empty & Missing Inputs**: `""`, whitespace-only, `null`/`undefined`, empty arrays, zero items, missing optional fields, omitted JSON keys.
- **Type & Numeric Boundaries**: `0`, `-1`, negative amounts/quantities, very large numbers (`MAX_SAFE_INTEGER`), floating-point currency rounding drift (e.g., `0.1 + 0.2`, cent truncation, tax/discount summation mismatch), division by zero.
- **String & Encoding Boundaries**: Very long strings, multibyte/Korean/emoji/surrogate pairs, special characters, leading/trailing spaces, duplicate names/keys, case sensitivity.
- **Date, Time & Timezone Boundaries**: UTC vs local timezone conversion, midnight rollover (`23:59` → `00:00`), month-end (`Jan 31 + 1 month`), leap day (`Feb 29`), DST transitions, client clock skew vs server time, expired deadlines/windows.
- **Large Data Volumes**: 0 items, 1 item, exact page-size boundary, N+1 page boundary, thousands of records (sorting, filtering, aggregation, export).

## 2. Concurrency, Idempotency & Data Integrity

Check every state-mutating flow (`POST`/`PUT`/`PATCH`/`DELETE`, local DB writes, sync jobs):
- **Duplicate Requests / Double-Submit**: What happens if a user double-clicks Submit, taps twice on a slow network, or a client retries after a timeout? Check for idempotency keys, UI submit-locking, or server-side deduplication.
- **Concurrent Edits / Lost Updates**: Two tabs, devices, or users editing the same entity simultaneously—check for read-modify-write races, missing optimistic locking/version checks, or atomic updates.
- **Transaction Atomicity**: Multi-step writes (e.g., deduct balance + create ledger row + update summary) must execute atomically; verify partial failure does not leave orphaned or inconsistent records.
- **State Machine Integrity**: Can an entity skip states or transition backward illegally (e.g., canceling an already-completed order, refunding twice, editing a locked/archived item via direct API call)?

## 3. Fault Tolerance, Crash & Recovery

- **Network Errors & Timeouts**: What happens on 4xx, 5xx, timeout, or connection drop mid-mutation? Does optimistic UI roll back accurately? Is user-entered data preserved so they can retry?
- **App Termination & Relaunch**: Browser refresh, tab close, or mobile OS process death/background kill mid-flow—does persisted state reload cleanly without corruption, stuck flags, or lost drafts?
- **Sync & Cache Incoherence**: Stale client caches after mutation, conflict resolution between local and remote storage, partial migration failure on schema upgrade.

## 4. Property & Invariant Reasoning (PBT Lens)

Where core calculations, parsers, serializers, formatters, normalizers, or state transitions exist, test or inspect them against **strong algebraic properties** (ordered weakest → strongest):

`no crash` → `type preservation` → `domain invariant` → `idempotence (f(f(x)) == f(x))` → `roundtrip / inverse / reference oracle`

- **Avoid Tautologies**: Never treat a test that repeats the implementation formula as valid verification.
- **Avoid Vacuity**: Ensure filters/preconditions do not discard nearly all inputs.
- **Failure Grounding (Distinguish Bug vs Bad Assumption)**: When a check or test fails on an edge input, verify what the code actually promises in descending authority:
  1. Authoritative spec / RFC / requirements doc
  2. Type signature / DB schema / API contract
  3. Docstrings / comments / existing tests
  4. Function name (weakest—never rely on name alone)
  Classify honestly: **Code Bug** (violates documented/implied user contract), **Ambiguous Spec** (needs product decision), or **Invalid Precondition** (not a bug).

## 5. Existing Tests & Regression Risks

- Run the project's existing test suite (without installing new packages; adding a new test library like `fast-check` or `hypothesis` requires explicit user approval).
- Capture exact pass/fail counts and failing traces into `evidence/`.
- Identify critical P0/P1 invariants and bug-prone modules that have **zero or brittle test coverage**, and call out concrete regression risks—only where tied to real business logic, not arbitrary coverage-percentage targets.
