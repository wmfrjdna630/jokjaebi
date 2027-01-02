# Optional Platform Adapters (OpenAI Codex & Google Antigravity)

The core `full-app-audit` workflow requires **no** platform-exclusive features and works with standard file + terminal tools everywhere. Use these optional enhancements only when running on the corresponding platform.

---

## 1. OpenAI Codex

- **Discovery & Invocation**:
  - Workspace path `.agents/skills/full-app-audit/` is discovered automatically up to the Git repository root.
  - Explicit invocation: `$full-app-audit`
  - Optional UI & policy config lives in `agents/openai.yaml` (`allow_implicit_invocation: true`).
- **Parallelizing Large Audits (Optional)**:
  - For large monorepos, Codex may delegate independent Phase 3 domain passes (e.g., Security vs Logic vs Performance) or Phase 5 independent refutation passes to fresh worker subagents, passing `01-context-dossier.md` and `02-audit-plan.md` so workers avoid re-mapping the repo.
  - The parent coordinator always owns `state.json`, ledger deduplication, and `06-final-report.md`.
- **Web Runtime**:
  - Prefer `playwright-cli` or the repository's existing Playwright suite. Avoid relying on experimental Codex-only `js_repl` / `--sandbox danger-full-access` unless the user explicitly opts in.

---

## 2. Google Antigravity (Gemini)

- **Discovery & Invocation**:
  - Workspace path `.agents/skills/full-app-audit/` is discovered automatically up to `.git`/`.jj` root.
  - Explicit invocation: `/full-app-audit` (CLI live reload after edits: `/skills reload`).
  - `agents/openai.yaml` is safely ignored by Antigravity.
- **Built-In Browser Subagent (Web Runtime Fallback/Accelerator)**:
  - If `playwright-cli` is unavailable during Phase 4 Web verification, delegate live browser navigation, visual/viewport inspection, form interaction, console/UI observation, and exploratory UX checks to Antigravity's built-in `browser` subagent with a clear isolated `localhost` URL and explicit completion criteria.
  - **Windows Sandbox Note**: On Windows, a local server started inside the sandbox is only reachable from the same command, not from the browser subagent or user browser. If live browser verification requires an externally reachable local dev server, inform the user that the local test server must run outside the sandbox before launching it.
- **Subagents for Context Protection & Unbiased Refutation**:
  - Use `invoke_subagent` (e.g., `research` for read-only domain analysis or `self` for Phase 5 independent refutation) so a fresh context challenges candidate findings without confirmation bias.
- **Artifacts**:
  - Keep canonical audit artifacts in `.audit-runs/<run-id>/` so they remain tool-agnostic and resumable from Codex too; optionally mirror `06-final-report.md` as a user-facing Artifact for clean review in Antigravity App/IDE.
