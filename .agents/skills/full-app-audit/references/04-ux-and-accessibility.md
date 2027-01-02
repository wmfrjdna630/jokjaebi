# Domain D: UI/UX Usability & Accessibility Audit

Evaluate the interface from the perspective of a **real first-time user** trying to accomplish goals without reading source code or developer docs. Distinguish genuine usability/accessibility defects from subjective design taste.

## 1. First-Time User Journey & Task Friction

- **Discoverability & Mental Model**: Can a new user tell what the screen is for and what the primary action is within seconds? Are primary actions hidden, ambiguous, or buried behind unnecessary clicks?
- **Workflow Efficiency**: Flag repetitive multi-step friction, dead-end screens, broken Back navigation, forced re-entry of previously typed fields on validation error, or unexpected state resets.
- **Copy, Terminology & Error Messages**:
  - Flag developer jargon, raw HTTP codes (`500`, `ERR_BAD_REQUEST`), or vague messages (`"Error"`, `"Failed"`, `"잘못된 요청"`) that do not tell the user **what happened and what to do next**.
  - Check button/action labels for clarity on irreversible actions (e.g., `"삭제"` vs vague `"확인"`).

## 2. Essential States & User Safety

Verify every core screen and mutation handles all 5 states gracefully:
1. **Loading State**: Visible feedback during async work; submit button prevented from accidental double-submission while in flight.
2. **Empty State**: Helpful explanation and clear next action/CTA instead of a blank screen, broken table, or `NaN`/`undefined`.
3. **Error State & Recovery**: Non-destructive error display with a working retry or escape path (never trap the user in an infinite spinner or blank screen).
4. **Destructive Action Guard**: Deleting data, canceling paid/irreversible actions, or resetting state requires explicit confirmation or an undo window.
5. **Unsaved Changes**: Long or costly forms warn before losing unsaved edits on accidental navigation/close where appropriate.

## 3. Accessibility & Interaction Defects (WCAG Practical Baseline)

- **Semantic Controls**: Real `<button>` for actions and `<a>`/`<Link>` for navigation—flag `<div onClick>`/`<span onClick>` lacking keyboard activation (`Enter`/`Space`) and semantics.
- **Labels & Names**: Every form input has a clickable `<label>` (`htmlFor`/wrapping) or accessible name; icon-only buttons have `aria-label` (Web) / `contentDescription` (Android); meaningful images have `alt`.
- **Keyboard & Focus**: All interactive flows reachable by `Tab`/`Shift+Tab`; visible focus indicator (`:focus-visible`, never bare `outline: none` without replacement); sticky headers/footers/modals must not obscure focused elements; modals trap focus and close on `Escape`.
- **Forms Usability**: Appropriate `type`/`inputmode` (numeric, email, tel), never block copy/paste (`onPaste` + `preventDefault`), inline errors near the invalid field with focus moved to the first error on submit.
- **Touch & Readability**: Adequate touch targets (≥44×44 CSS px on Web, ≥48×48dp on Android) with spacing to prevent mis-taps; readable base font size and sufficient text/background contrast; never disable pinch-zoom (`user-scalable=no` / `maximum-scale=1`).
- **Dynamic Feedback & Motion**: Important async toasts/errors announce via `aria-live="polite"` (or platform equivalent); respect reduced-motion preferences for large/continuous animations.

## 4. Layout, Viewport & Input Interference

- **Multi-Viewport Resilience**: Check desktop and narrow mobile widths (e.g., 360–390px) plus minimum supported window size. Flag horizontal overflow, clipped buttons/text, overlapping elements, or unreachable primary actions.
- **Long & Dynamic Content**: Test short, realistic, and very long text (including Korean/long URLs/high-digit numbers) for clipping, broken flex containers (missing `min-w-0`), or layout blowouts.
- **Scroll & Virtual Keyboard Interference**: Modals/drawers contain overscroll properly; on mobile web and native apps, opening the virtual keyboard must not permanently obscure the active input or primary Submit button.
- **Theme / Dark Mode**: If dark mode is supported, verify readable contrast on inputs, native `<select>` dropdowns, placeholders, and icons.

## 5. Exploratory UX Testing (During Phase 4 Runtime)

After scripted checks pass, spend 30–90 seconds using the app like an impatient or unfamiliar user:
- Try unexpected navigation order (Back/Forward, reload mid-form, rapid taps, toggling states on → off → on).
- Inspect the **densest realistic state** (many items, long labels, active filters), not just empty/default screens.
- Ask explicitly before finishing: *"What visible or interactive defect would immediately frustrate or embarrass a real user?"*

## 6. Strict Anti-Noise Filter (DO NOT Report as Bugs)

Never file findings for subjective preferences or stylistic trivia:
- Punctuation/typography taste (`...` vs `…`, straight vs curly quotes, `&` vs `"and"`, Title Case vs Sentence case).
- Subjective color palette, font family, or aesthetic preferences that have no contrast, legibility, or usability defect.
- Requiring URL query sync for trivial ephemeral UI state (e.g., tooltip or temporary accordion).
- Micro-polish nitpicks unrelated to user confusion, accessibility failure, layout breakage, or task friction.
