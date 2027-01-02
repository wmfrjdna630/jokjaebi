# `full-app-audit` — Comprehensive Pre-Release Quality Audit Skill

A reusable, cross-platform **Agent Skill** built on the [Agent Skills open standard](https://agentskills.io/specification) for **OpenAI Codex** and **Google Antigravity (Gemini)**.

Instead of doing a shallow single-pass code review, this skill enforces a structured **7-phase pre-release audit**:
1. Pure context & specification understanding (separated from bug hunting)
2. Feature inventory, risk-based planning, and explicit N/A exclusions
3. Multi-domain static analysis & automated testing (Security via OWASP ASVS v5.0 / MASVS v2.1, Business Logic, UX/Accessibility, Performance/Reliability)
4. Isolated runtime verification (Web Playwright/Browser, Android Emulator + ADB, API/CLI) + exploratory UX testing
5. Reproduction, independent refutation (false-positive elimination), root-cause deduplication, and strict evidence grading
6. Consolidated release-readiness report
7. Hard approval gate before any product code modification

---

## Directory Structure

```text
.agents/skills/full-app-audit/
├── SKILL.md                           # Concise master orchestrator (~175 lines)
├── README.md                          # Platform installation & usage guide
├── agents/
│   └── openai.yaml                    # Optional Codex UI/policy metadata (ignored by Antigravity)
├── references/                        # Loaded strictly on demand (1 level deep)
│   ├── 01-context-and-spec.md
│   ├── 02-security-audit.md
│   ├── 03-logic-and-testing.md
│   ├── 04-ux-and-accessibility.md
│   ├── 05-performance-reliability.md
│   ├── 06-runtime-verification.md
│   ├── 07-triage-and-evidence.md
│   └── platform-adapters.md
├── templates/                         # Standardized persisted artifacts
│   ├── audit-state.json
│   ├── context-dossier.md
│   ├── audit-plan.md
│   ├── finding-record.md
│   └── final-report.md
└── scripts/                           # Optional zero-dependency Python 3 helpers
    ├── audit_state.py
    └── android_ui_helper.py
```

---

## Platform Compatibility & Usage

This skill conforms to the shared denominator of the **Agent Skills standard**, **OpenAI Codex**, and **Google Antigravity**:
- **Common workspace path**: `.agents/skills/full-app-audit/` (discovered automatically by both Codex and Antigravity when committed at the repository root).
- **Frontmatter**: Uses only portable standard fields (`name`, `description`, `license`, `metadata`), keeping `description` concise (~465 chars) and `SKILL.md` well under Antigravity's 24 KB / 800-line ceiling and `agentskills.io`'s 500-line recommendation.
- **No mandatory platform-exclusive dependencies**: Works with standard shell/file tools everywhere; optional platform accelerations are isolated in `references/platform-adapters.md`.

### Using in Google Antigravity (Gemini)

- **Workspace installation (already active when placed in repo)**:
  ```text
  <repo-root>/.agents/skills/full-app-audit/
  ```
- **Global installation (across all workspaces)**:
  Copy `full-app-audit/` into `~/.gemini/config/skills/full-app-audit/` (highest personal precedence) or `~/.agents/skills/full-app-audit/` (shared cross-tool path).
- **Invocation**:
  - **Explicit**: Type `/full-app-audit` in Antigravity App, IDE, Web, Mobile, or CLI (`agy`).
  - **Automatic**: Ask e.g. *"앱 출시 전 종합 품질 검증을 진행해줘"* or *"Run a pre-release quality audit on this app"*.
  - **CLI live reload**: After editing skill files in Antigravity CLI, run `/skills reload`.

### Using in OpenAI Codex

- **Workspace installation (already active when placed in repo)**:
  ```text
  <repo-root>/.agents/skills/full-app-audit/
  ```
  Codex automatically scans `$CWD/.agents/skills` up to `$REPO_ROOT/.agents/skills`.
- **Global installation (across all projects)**:
  Copy `full-app-audit/` into `~/.agents/skills/full-app-audit/` (or `~/.codex/skills/full-app-audit/`).
- **Invocation**:
  - **Explicit**: Type `$full-app-audit` in Codex CLI, IDE extension, or App.
  - **Automatic**: Enabled via `agents/openai.yaml` (`policy.allow_implicit_invocation: true`) when prompting for a pre-release or multi-domain audit.
  - **UI metadata**: `agents/openai.yaml` configures display name, short description, and default prompt for Codex surfaces while remaining harmlessly ignored by Antigravity.

---

## Reusing in Other Projects

1. Copy `.agents/skills/full-app-audit/` into `<other-repo>/.agents/skills/full-app-audit/` (or your global `~/.agents/skills/` folder).
2. Add `.audit-runs/` to your target repository's `.gitignore` so temporary audit state, logs, and screenshots are never accidentally committed:
   ```gitignore
   # Local pre-release audit working files and evidence
   .audit-runs/
   ```
3. Invoke `/full-app-audit` (Antigravity) or `$full-app-audit` (Codex). Irrelevant domains (e.g., Android checks on a web-only app, or multi-tenant checks on a local single-user app) are automatically excluded with explicit rationale.

---

## Resuming Long Audits Across Sessions

All audit state is persisted under `.audit-runs/<YYYYMMDD>-<scope>/`:
- `state.json` — current phase, domain completion statuses, tool capabilities, and `reviewed_files` cache.
- `01-context-dossier.md` — architecture, data flows, invariants, `nothing found` list, spec compliance matrix.
- `02-audit-plan.md` — feature risk matrix, N/A exclusions, runtime QA inventory.
- `03-findings-ledger.jsonl` — append-only findings ledger.
- `evidence/` — screenshots, logs, test outputs.
- `06-final-report.md` — final release-readiness report.

To resume in a fresh session, simply say:
> *"`.audit-runs/<run-id>/`에서 중단된 `full-app-audit` 검증을 이어서 진행해줘."*

The agent loads `state.json`, `01-context-dossier.md`, `02-audit-plan.md`, and open ledger items without re-reading unchanged files.

---

## Optional Helper Scripts

Both scripts use **Python 3.8+ standard library only** (zero third-party packages, explicit UTF-8 I/O, no network access, no shell injection). They are strictly optional; if Python is not installed, the agent executes the same operations directly via native file tools / shell commands.

```bash
# Audit workspace & ledger helper
python3 .agents/skills/full-app-audit/scripts/audit_state.py --help

# Android UI-tree summarizer & bounds coordinate picker (UTF-8 safe on Windows/macOS/Linux)
python3 .agents/skills/full-app-audit/scripts/android_ui_helper.py --help
```

---

## Safety Rules

- Never run destructive, security, or mutation tests against production servers, real accounts, or real user data.
- Never commit `.audit-runs/` outputs containing screenshots, logs, or redacted security findings to public repositories without review.
- Product source code is never modified until you explicitly approve findings from the Phase 6 report.

## License

MIT License. Written originally from scratch; methodology inspired by industry best practices in context-first auditing, repo-grounded threat modeling, OWASP ASVS v5.0 / MASVS v2.1, property-based invariant reasoning, and evidence-gated verification.
