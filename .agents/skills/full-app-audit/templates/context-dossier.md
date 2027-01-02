# Phase 1: Context Dossier & Specification Matrix

> **Pure Context Document**: Records architecture, data flows, trust boundaries, invariants, unverified assumptions (`nothing found`), and spec alignment. Do **not** include severity ratings, exploit proposals, or code fixes here.

- **Audit ID**: `<YYYYMMDD-scope>`
- **Target Root / Commit**: `<path>` (`<git SHA or N/A>`)
- **Date**: `<YYYY-MM-DD>`

---

## 1. Project Overview & Tech Stack
- **Application Type**: `<Web SPA / SSR / API Server / Android / iOS / Desktop / Monorepo / CLI>`
- **Primary Languages & Frameworks**:
- **Build & Test Tooling**:
- **External Dependencies & Services** (DB, Auth, Payment, Storage, 3rd-Party APIs):

## 2. Scope Boundary (Runtime vs Dev/CI/Test)
- **Production Runtime Paths**:
- **Build / CI / Scripts / Tooling (separated)**:
- **Tests / Fixtures / Examples (separated)**:

## 3. Core Features & Real User Scenarios
| Feature ID | Feature Name | Primary Actor | Real User Scenario (Entry → Outcome) | Core Files |
|---|---|---|---|---|
| F-01 | | | | |

## 4. Architecture, Data Flows & Trust Boundaries

### 4.1 System Diagram
```mermaid
flowchart LR
    U["End User"] --> FE["Frontend / Client"]
    FE -->|API Request| BE["Backend / Service"]
    BE --> DB["Data Store"]
```

### 4.2 Trust Boundaries & Entry Points
| Boundary / Entry Point | Source → Destination | Data Crossing (PII/Tokens/Input) | Protocol & Controls Observed | Evidence (`file:line`) |
|---|---|---|---|---|
| TB-01 | | | | |

### 4.3 Authentication, Authorization, Storage & Sync
- **Authentication mechanism**: (cite `file:line`)
- **Authorization / tenant isolation model**: (cite `file:line` or `nothing found`)
- **Client/Local storage & sensitive data**: (cite `file:line`)
- **Server persistence, transactions & offline sync**: (cite `file:line`)

## 5. Core Business Rules, Invariants & Unenforced Assumptions

### 5.1 System Invariants (Must Always Hold)
| Inv ID | Invariant Statement | Enforced At (`file:line`) | Cross-Function Coupling / Notes |
|---|---|---|---|
| INV-01 | | | |

### 5.2 Unenforced Assumptions (`nothing found`)
> List every assumption the code relies on where tracing callers and callees found no enforcing check.
- `<file:line>` (`<function>`): Assumes `<precondition>` — `establishedBy: nothing found`

## 6. Specification-to-Code Compliance Matrix
*(If no spec/requirements documentation exists in the repository, state `"명세 문서 부재 — 해당 없음(N/A)"` and skip the table.)*

- **Authoritative Spec Sources Reviewed**: `<paths>`

| Spec ID | Requirement Summary (Spec Ref) | Verdict | Code Evidence / Searched Patterns | Behavioral Consequence Note |
|---|---|---|---|---|
| SPEC-01 | | `implemented` / `partial` / `contradicted` / `stronger-than-spec` / `absent` / `undecidable` | | |

### 6.1 Reverse Check (Undocumented Code Behavior)
- `<file:line>`: Behavior not described in any reviewed specification.

## 7. Open Questions & Coverage Notes
- `unclear; need to inspect <X>` (never guess or hedge with "probably")
- **Areas Not Read Yet (if scoped or capped)**:
