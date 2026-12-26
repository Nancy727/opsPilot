# Implementation record

Last updated 26 December 2026. **Status: works locally against fixtures. Not validated against live providers and not deployed.**

## Test results

| Suite | Environment | Result |
| --- | --- | --- |
| `pnpm test` | Node 22, Vitest 5 | 139 of 139 passed |
| `pnpm test:integration` | Workers runtime (workerd) with real local D1 migrations | 43 of 43 passed |
| `pnpm test:e2e` | Headless Chromium, production build and production security policy | 12 of 12 passed |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | | Passed |
| Accessibility rules (axe, WCAG 2.2 AA tags) | Every page in light and dark at 1440 px | No violations |
| Reflow | Every page at 320 px, plus an incident at the equivalent of 200% zoom | No sideways scrolling |
| Fresh clone | Install, `pnpm dev`, `pnpm seed:demo` | Worked |

## Measurements

| Measure | Result | Target |
| --- | --- | --- |
| Initial JavaScript | 162 KiB gzip | 250 KiB |
| Landing LCP and CLS, median of 5 | 1.38 s and 0 | 2.5 s and 0.1 |
| Dashboard content ready, median of 5 | 1.88 s | 3 s |
| D1 rows for one healthy check | 6 written, 67 read | Estimates in code are 9 and 260 |
| Retrieval Recall@3, 20 answerable synthetic queries | 0.95 | None set |
| Retrieval false matches, 6 no-answer queries | 1 | None set |

The page timings used simulated mobile 4G with a 4x slower CPU and a local server. The dashboard had 3 services, which is the limit for one owner, so it had fewer than the ten seeded cards named in the plan. Reports are in `docs/reports`.

## Requirement groups

| Group | Code | Tests | Outcome | Not verified |
| --- | --- | --- | --- | --- |
| 03 Visual direction | `packages/ui`, `apps/web/src/components`, `pages` | Browser suite, `docs/screenshots` | Built and reviewed by eye at five widths in two themes | No automated pixel comparison |
| 04 Three.js | `apps/web/src/scenes`, `components/service-map.tsx` | A16 | 3D and SVG versions work, with the same drawer | Real GPUs and phones. Tests used software rendering |
| Pilot Buddy | `apps/web/src/buddy` | `tests/e2e/buddy.spec.ts`, `apps/web/test/buddy.test.ts` | Client-side guide with keyword matching. It opens pages, flies to controls and speaks replies with on-device voices, and never changes data | Real GPUs, phones and real voices |
| Motion | `apps/web/src/lib/store.ts` | Buddy tests | The in-app pause control was removed on request. Only the device's reduced-motion setting stills the scenes | WCAG 2.2.2 expects a pause control for long-running motion, so this is a known gap |
| 05 Screens | `apps/web/src/main.tsx`, `pages` | Browser suite | Every listed route exists | |
| 06 Architecture | `docs/ARCHITECTURE.md` | Bundle check | Fixtures are absent from the production bundle | |
| 07 Sign-in and targets | `handlers-account.ts`, `probe.ts`, `domain/url.ts` | A03, A04 | Passed with a fake GitHub | Live OAuth, live targets |
| 08 Monitoring | `scheduler.ts`, `monitoring.ts`, `domain/reducer.ts`, `stats.ts` | A05 to A08 | Passed | Real cron timing, 10 ms CPU limit |
| 09 Diagnostics | `domain/analyse.ts`, `config.ts`, `retrieval.ts`, `diagnosis.ts`, `ai.ts` | A02, A10 | Passed with a stubbed model | Live Workers AI |
| 10 GitHub and retries | `github.ts`, `actions.ts`, `handlers-workspace.ts` | A11 to A13 | Passed against contract fixtures | Live GitHub Apps |
| 10 Alerts and status page | `notify.ts`, `handlers-workspace.ts` | A14, A15 | Passed against fixtures | Live Telegram and Discord |
| 11 Persistence | `apps/api/migrations` | A07, A09, A17 | Passed | Backup and restore on remote D1 |
| 12 HTTP contract | `packages/contracts`, `docs/openapi.json` | Every route has a handler and rejects missing sessions. Every response produced in tests is checked against its schema | Passed | |
| 13 Budget | `quota.ts`, `domain/policy.ts` | A18 | Passed in simulation | Real provider usage |
| 14 Operations | `render.yaml`, `vercel.json`, `wrangler.jsonc`, `docs/DEPLOYMENT.md` | Worker dry run | Configuration written | Any real deployment or rollback |
| 15 Offline ML | `ml` | Shared cases with the live rule | Ran on synthetic data | Real latency data |
| 16 Demo | `domain/demo.ts`, `pages/demo.tsx` | Browser suite | Passed | Five-person usability test not held |

## Acceptance tests

| ID | Result | Where |
| --- | --- | --- |
| A01 | Passed | `api.test.ts`, bundle check, manual fresh clone |
| A02 | Passed | `domain.test.ts`, `surface.spec.ts` with network capture |
| A03 | Passed | `api.test.ts`, `surface.spec.ts` |
| A04 | Passed | `domain.test.ts`, `api.test.ts` |
| A05 | Passed with a simulated clock | `api.test.ts` |
| A06, A07, A08 | Passed | `domain.test.ts`, `api.test.ts` |
| A09, A10, A11, A12, A13, A14 | Passed against fixtures | `api.test.ts` |
| A15, A16 | Passed | `api.test.ts`, `surface.spec.ts` |
| A17, A18 | Passed | `api.test.ts` |
| A19 | Passed for wrapping in print layout | `domain.test.ts`, `surface.spec.ts` |
| A20 | Passed against fixtures | `journey.spec.ts` |

## Milestones

M1 to M6 meet their gates locally. M7 is incomplete until the pending items below are done.

## Pending

1. **Live validation.** Sign-in, probes, cron, alerts, GitHub Apps and Workers AI need real accounts. Follow `docs/DEPLOYMENT.md`.
2. **CPU time on Workers Free.** The 10 ms limit is unmeasured. Staging starts with one monitor for this reason. Large account exports are the most likely request to exceed it.
3. **Firefox and WebKit.** They were not available where this was built. `ALL_BROWSERS=1` and the CI workflow run the signed-out tests in both. Signed-in tests run only in Chromium: Firefox lacks phone emulation, and WebKit refuses the sign-in cookie over local HTTP.
4. **Assistive technology.** Keyboard paths are tested. No one has used a screen reader on it yet.
5. **Usability test** with five consenting developers. See `docs/USABILITY.md`.
6. **Independent security review.**

## Known limits

- The server stores a key version but cannot rotate the encryption key without owners adding their channels again.
- Read limits are approximate because they are counted in memory.
- The search "my instance keeps falling asleep" misses the matching runbook, because retrieval matches words and not meaning.
- Redaction misses unusual secret formats.

## Credentials needed

Required: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `DATA_ENCRYPTION_KEY`, a D1 database ID and the final origins. Optional groups are in `docs/PROVIDERS.md`.
