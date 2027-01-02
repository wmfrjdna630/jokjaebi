# Domain E: Performance, Scalability & Reliability

Identify performance bottlenecks, resource leaks, and reliability weaknesses that visibly degrade user experience or cause failures under realistic load, large datasets, or unstable networks. Ground every finding in concrete code paths or measured runtime evidence.

## 1. Frontend / Web Performance

Prioritize high-impact user-visible bottlenecks over micro-optimizations:
- **Request Waterfalls & Redundant Fetches**: Sequential `await` chains for independent API calls (use parallelization), duplicate identical requests on mount/re-render, missing request deduplication/caching, or refetch storms triggered by unstable effect dependencies.
- **Bundle & Startup Weight**: Unnecessarily eager imports of heavy charts/editors/PDF/date libraries on the initial route, barrel imports pulling large unused trees, unoptimized giant media assets blocking first paint.
- **Rendering & Interactivity**: Expensive synchronous filtering/sorting/layout reads (`getBoundingClientRect`, `offsetHeight`) inside render loops or every keystroke; avoidable whole-page re-renders on small state updates; unvirtualized large lists (e.g., rendering hundreds/thousands of DOM nodes at once without pagination, windowing, or `content-visibility: auto`).
- **Memory & Resource Leaks**: `addEventListener`, `setInterval`/`setTimeout`, `ResizeObserver`/`IntersectionObserver`, WebSockets, subscriptions, or `URL.createObjectURL` created without cleanup on unmount/close.

## 2. Backend, Database & API Performance

- **Database Bottlenecks**: N+1 query loops inside list serialization or handlers; unbounded queries (`SELECT *` without `LIMIT`/pagination); full-table scans on filter/sort columns lacking indexes; holding DB transactions open across slow external HTTP calls.
- **External Call Resilience**: Outbound HTTP/RPC/LLM/payment calls missing explicit connect/read timeouts, retry limits with backoff, or graceful degradation when a third-party dependency stalls.
- **Resource & Concurrency Limits**: Unbounded in-memory caches/arrays growing per request, unclosed file handles/DB connections/streams, CPU-intensive synchronous work blocking the main event loop or request worker threads.

## 3. Mobile / Android Performance & Memory (Apply Only to Mobile Apps)

- **Main-Thread Stalls & Jank**: Disk I/O, DB queries, JSON parsing, bitmap decoding, or network calls on the UI/main thread; excessive Compose recompositions or RecyclerView/View inflation work during scroll.
- **Lifecycle & Memory Leaks**: Static or singleton references holding `Activity`/`Context`/`View`, uncancelled coroutines/listeners/observers/broadcast receivers across lifecycle transitions, large bitmaps loaded without downsampling.
- **Runtime Evidence (when emulator/ADB is available)**:
  - Frame stats: `adb -s <serial> shell dumpsys gfxinfo <pkg> reset` → exercise one focused flow → `dumpsys gfxinfo <pkg>` (check janky frames, p90/p95/p99 spikes, slow UI thread/draw counters).
  - Memory snapshot: exercise flow → return to idle screen → `adb -s <serial> shell dumpsys meminfo <pkg>` (inspect `TOTAL PSS`, Java/native heap, `Views`, `Activities` counts across repeated cycles).
  - **Caveat discipline**: On emulators, single-run timing or memory numbers are noisy—treat a single spike as a lead, verify by repeating the focused flow or corroborating in code, and never claim leak roots from `meminfo` alone without code or heap-reference evidence.

## 4. Offline, Flaky Networks & Failure Recovery

- **Slow / Dropped Connections**: Simulate or trace slow responses, offline state, and 5xx/429 responses. Check for stuck infinite loading spinners, unhandled promise rejections, white screens, or duplicate writes upon reconnection.
- **Error Boundaries & Graceful Degradation**: Does a failure in one non-critical widget crash the entire screen? Are client/server error boundaries in place with clear recovery actions?
- **Observability & Maintainability Risks**: Silently swallowed `catch {}` blocks hiding data-corrupting failures, missing error context for production debugging (while keeping PII/secrets out of logs), or fragile tightly coupled state/config likely to cause release regressions.

## 5. Performance Anti-Noise Filter

- Do **not** report speculative micro-optimizations (e.g., `.map().filter()` on a 10-item array, minor memoization guesses) without realistic scale impact or measured slowness.
- Always state the realistic threshold or workload where the user actually feels the degradation (e.g., *"with >200 expenses, every keystroke re-sorts and re-renders all rows"*).
