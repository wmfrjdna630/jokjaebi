# Phase 4: Isolated Runtime Verification (Web, Android, API/CLI)

Verify real application behavior in an isolated test environment. Distinguish runtime-reproduced defects (`재현 확인`) strictly from static code findings (`코드 근거 확인`), and mark unavailable runtime checks honestly as `미검증`.

## 1. Mandatory Safety & Isolation Pre-Check

Before starting any server, browser, emulator, or request:
1. Confirm target endpoints are **local (`127.0.0.1` / `localhost`) or explicitly approved isolated staging**—NEVER production URLs or production databases.
2. Confirm all credentials and inputs are **synthetic test accounts and dummy data**—NEVER real user accounts or real personal data.
3. Confirm no outbound emails, SMS, push notifications, webhooks, or billing calls reach real external recipients.
4. Store all runtime artifacts (screenshots, logs, traces, UI dumps) under `.audit-runs/<run-id>/evidence/`, never inside the skill folder or committed product source.

## 2. Web Runtime Verification

Select the first available tool in the environment (see `references/platform-adapters.md` for platform-specific browser tools):
1. **`playwright-cli`** (or `npx --no-install playwright cli` if locally installed—avoid `npx --yes` auto-downloading unvetted packages).
2. **Project's existing Playwright / Cypress / E2E runner** (run read-only/isolated specs or targeted checks).
3. **Platform built-in browser tool** (e.g., Antigravity `browser` subagent).

### Server Startup & Cleanup Discipline
- Start local dev/test servers in an isolated way and verify the port responds before navigating.
- **Fast-fail before browser launch**: If the app server fails to start (e.g., missing `node_modules` dependencies under a read-only audit), do **not** launch a browser session against a dead server; capture the boot log in `evidence/` and immediately record live web E2E scenarios as `미검증`.
- Do not redirect verbose server stdout/stderr to unread pipes (prevents deadlocks), and always terminate spawned server processes when finished (on Windows, ensure child processes are cleaned up).
- On Windows PowerShell, watch for `&` in URLs (quote URLs or use `--%` with `playwright-cli`).

### Two-Pass Web QA Protocol (From `02-audit-plan.md` Shared QA Inventory)
- **Pass 1 — Functional & Fault QA (Real User Inputs)**:
  - Drive flows with real clicks, typing, keyboard `Tab`/`Enter`/`Escape`, and form submits (do not treat DOM eval mutations as user signoff).
  - Verify critical happy paths, reversible toggles (initial → changed → initial), boundary inputs, double-submit behavior, and page reload persistence.
  - Inject/simulate failures where supported (e.g., `playwright-cli route "**/api/**" --status=500`, `--abort`, or offline mode) and verify graceful error UI + recovery.
  - Capture console errors and failed network requests (`playwright-cli console`, `playwright-cli requests`) into `evidence/`.
- **Pass 2 — Visual, Viewport-Fit & Exploratory QA**:
  - Inspect initial above-the-fold view AND densest realistic state at both desktop (e.g., `1280x800` or `1440x900`) and narrow mobile (`390x844`) viewports.
  - Combine screenshot review with numeric overflow/clipping checks (`document.documentElement.scrollWidth > clientWidth`, plus `getBoundingClientRect()` on fixed-shell containers). Visible clipping in a screenshot always overrides clean document scroll metrics.
  - Perform a 30–90s exploratory UX pass acting as an unfamiliar user (unexpected navigation order, Back/Forward, long text, rapid clicks).

## 3. Android Runtime Verification (Apply Only to Android Projects)

### Preflight & Target Safety
1. Run `adb devices` and select a booted **emulator** serial (`emulator-*`). Never run intrusive tests on a personal phone or production-signed build unless explicitly instructed and isolated.
2. Build & install the debug/test variant:
   - POSIX: `./gradlew :<module>:installDebug --console=plain --quiet`
   - Windows: `.\gradlew.bat :<module>:installDebug --console=plain --quiet`
3. Confirm activity & launch:
   - `adb -s <serial> shell cmd package resolve-activity --brief <package>`
   - `adb -s <serial> shell am start -n <package>/<activity>`

### UI-Tree-Driven Control Loop (No Pixel Guessing)
Always compute tap coordinates from the live UI XML hierarchy rather than guessing from screenshots:
1. Clear logs before focused flow: `adb -s <serial> logcat -c`
2. Dump UI tree to `evidence/ui-step.xml`:
   - `adb -s <serial> exec-out uiautomator dump /dev/tty > .audit-runs/<run-id>/evidence/ui-step.xml`
3. Summarize & pick coordinates:
   - **With Python 3**:
     - `python3 <skill-dir>/scripts/android_ui_helper.py summarize evidence/ui-step.xml`
     - `python3 <skill-dir>/scripts/android_ui_helper.py pick evidence/ui-step.xml --query "저장"`
   - **Without Python (Windows PowerShell fallback)**:
     ```powershell
     $raw = Get-Content -Raw -Encoding UTF8 evidence\ui-step.xml
     [xml]$doc = $raw.Substring(0, $raw.LastIndexOf('</hierarchy>') + 12)
     $doc.SelectNodes('//*[@text="저장" or @content-desc="저장"]') | ForEach-Object { $_.bounds }
     ```
   - Compute center `x = (x1 + x2) / 2`, `y = (y1 + y2) / 2`.
4. If target is missing and a `scrollable="true"` container exists, swipe (keeping ~150–200px away from screen edges to avoid system Back gesture), re-dump, and re-search at least once before concluding it is missing.
5. Interact & verify: `input tap <x> <y>`, `input text`, Back (`keyevent 4`), screen rotation, background/relaunch (`am force-stop` + `am start`), `screencap -p`, and capture `logcat -b crash` + `logcat -d --pid <pid>`.

## 4. Backend / API / CLI Runtime Verification

- Against an isolated local server/DB with synthetic accounts (e.g., `userA`, `userB`):
  - Test cross-user access (`userA` token requesting/mutating `userB` resource ID).
  - Test malformed/empty/boundary payloads and duplicate rapid submissions.
  - Test dependency failure/timeout handling and verify response status codes & absence of stack/secret leaks.

## 5. Honest `미검증` Policy (Never Fake Verification)

If a runtime environment or tool is unavailable (e.g., no Node/Playwright/browser, no Android emulator/ADB, missing sandbox network/port binding, missing third-party sandbox credentials):
- **Do not** mark runtime QA items as passed or findings as `재현 확인`.
- Record the exact skipped checks in `state.json` and the final report's **미검증 영역** table with:
  1. What could not be verified
  2. Exact environment/tool blocker
  3. Exact command/precondition needed for a developer or CI job to verify it
