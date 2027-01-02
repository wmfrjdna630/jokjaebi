# Phase 2: Risk-Based Audit Plan & QA Inventory

- **Audit ID**: `<YYYYMMDD-scope>`
- **Audit Mode**: `Full Release Audit` | `Scoped Audit (<scope>)`
- **Context Reference**: `01-context-dossier.md`

---

## 1. Domain Applicability & Exclusions (N/A)

| Domain | Applicable? | Applied Standards / Scope | Exclusion Rationale (if N/A) |
|---|---|---|---|
| A. Context & Spec | Yes / Partial | Context dossier + Spec matrix | |
| B. Security | Yes / No | OWASP ASVS v5.0 (L1/L2) / OWASP MASVS v2.1 | |
| C. Functional & Business Logic | Yes / No | Boundary, concurrency, recovery, invariants | |
| D. UI/UX & Accessibility | Yes / No | Usability, WCAG/keyboard, touch, responsive, exploratory | |
| E. Performance & Reliability | Yes / No | Latency, leaks, large data, offline/fault recovery | |

## 2. Feature Risk Ranking

| Priority | Feature ID & Name | Risk Drivers (Data Loss / Auth / Money / Core Flow) | Key Attack / Failure Surfaces | Planned Checks (Static + Runtime) |
|---|---|---|---|---|
| P0 | | | | |
| P1 | | | | |
| P2 | | | | |

## 3. Shared Runtime QA Inventory (Phase 4)
> Every critical user claim, control, state transition, and at least 2 off-happy-path exploratory scenarios.

| QA ID | Surface (Web/Android/API) | Type (Functional / Visual / Fault / Exploratory) | Scenario & Preconditions | Expected Observable Result | Runtime Tool / Feasibility |
|---|---|---|---|---|---|
| QA-01 | | Functional | | | Available / Unavailable (`미검증` 예정) |
| QA-02 | | Visual / Viewport | | | |
| QA-03 | | Fault / Network | | | |
| QA-04 | | Exploratory UX | | | |

## 4. Service Context Assumptions & Clarifications
- **Explicit Assumptions Affecting Risk Calibration**:
  1. `<Exposure / Tenancy / Data sensitivity assumption>`
- **User Clarifications Received** (or `"Proceeded with explicit assumptions above"`):
