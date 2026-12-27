# Implementation record

Last updated 27 December 2026. **Status: live at https://opspilot.nancy727.workers.dev. The public AI page is validated on Cloudflare. Sign-in, GitHub Apps, alerts and connectors are tested against fixtures only.**

## Live checks, 27 December 2026

| Check | Result |
| --- | --- |
| Site and API on one address, D1 migrations, health check | Working |
| Failure model, in the visitor's browser | Working |
| Search by meaning, `bge-small-en-v1.5` on Workers AI | Working. The right runbook came first and was cited for three of the four samples. The fourth, a plain failing test, has no matching runbook |
| Language model, `llama-3.3-70b-instruct-fp8-fast` on Workers AI | All four samples answered and passed the evidence checks, in 2.4 to 3.9 seconds |
| Sign-in | Not set up. The button says so and offers the AI page and the demo |

The model's instructions were reworded after the first live test so that answers open with what the log shows. All four samples were then run again. The 83% figure for the 0.6B model was measured before that change.

## Test results

| Suite | Environment | Result |
| --- | --- | --- |
| `pnpm test` | Node 22, Vitest 5 | 189 of 189 passed |
| `pnpm test:integration` | Workers runtime (workerd) with real local D1 migrations | 77 of 77 passed |
| `pnpm test:e2e` | Headless Chromium, production build and production security policy | 16 tests. The 10 signed-out tests passed on 27 December. The signed-in tests last passed before the final wording changes, and CI runs them on every push |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | | Passed |
| Accessibility rules (axe, WCAG 2.2 AA tags) | Every page in light and dark at 1440 px | No violations |
| Reflow | Every page at 320 px, plus an incident at the equivalent of 200% zoom | No sideways scrolling |
| Fresh clone | Install, `pnpm dev`, `pnpm seed:demo` | Worked |

## Measurements

| Measure | Result | Target |
| --- | --- | --- |
| Initial JavaScript | 166 KiB gzip | 250 KiB |
| Landing LCP and CLS, median of 5 | 1.28 s and 0 | 2.5 s and 0.1 |
| Dashboard content ready and CLS, median of 5 | 1.76 s and 0.06 | 3 s and 0.1 |
| D1 rows for one dashboard load, 60 runs and 10 containers | 221 read | 900 |
| D1 rows for one connector report with no change | 6 written | 15 |
| D1 rows for one healthy check | 6 written, 67 read | Estimates in code are 9 and 260 |
| Retrieval Recall@3, 20 answerable synthetic queries | 0.95 | None set |
| Retrieval false matches, 6 no-answer queries | 1 | None set |

The page timings used simulated mobile 4G with a 4x slower CPU and a local server. The dashboard had 3 services, which is the limit for one owner, so it had fewer than the ten seeded cards named in the plan. Reports are in `docs/reports`.

## Delivery platform: audit and result

The audit compared 22 requested capabilities with the code of 26 December 2026. "Before" is what existed then. All of these pass against local fixtures. None has been run against a live provider.

| # | Capability | Before | Now | Code | Not verified |
| --- | --- | --- | --- | --- | --- |
| 1 | Integration hub | GitHub and alerts only | Built | `pages/workspace.tsx`, `components/connectors.tsx` | Live accounts |
| 2 | GitHub Actions runs and jobs | Runs only | Built, with jobs and steps | `pipelines.ts` | Live GitHub |
| 3 | Jenkins | Missing | Built, through the connector | `connector`, `connectors.ts` | A real Jenkins server |
| 4 | Docker containers | Missing | Built, through the connector | same | A real Docker engine |
| 5 | Prometheus | Missing | Built, up to six queries | same | A real Prometheus server |
| 6 | Grafana alerts | Missing | Built | `connectors.ts` | A real Grafana server |
| 7 | Automatic log retrieval | Missing | Built. One log a minute, the last 96 KB | `pipelines.ts` | The storage host GitHub uses today |
| 8 | Log parsing and redaction | Paste only | Built for fetched logs | `domain/logs.ts` | Unusual secret formats |
| 9 | Failed stage | Missing | Built | `pipelines.ts` | |
| 10 | Source file and line | Missing | Built, and checked at the commit | `domain/logs.ts` | Formats of less common tools |
| 11 | Event correlation | Incident and deployment only | Built for six kinds of event | `domain/correlate.ts` | |
| 12 | Root cause analysis | Incidents only | Built for pipelines. Rules first, AI by consent | `domain/pipeline.ts`, `ai.ts` | Live Workers AI |
| 13 | Code fix suggestions | Missing | Built. Compiler and linter corrections, or a checked AI patch | `fixes.ts`, `domain/patch.ts` | Live Workers AI |
| 14 | Side-by-side diff | Missing | Built | `components/devops.tsx` | Screen readers |
| 15 | Draft pull requests | Missing | Built, through a third app | `fixes.ts` | Live GitHub |
| 16 | Controlled reruns | Inside an incident only | Built for any failed run, and for Jenkins | `reruns.ts` | Live GitHub and Jenkins |
| 17 | Recovery check | Uptime only | Built. A passing pipeline alone is never called recovered | `pipelines.ts` | |
| 18 | Copilot | One incident at a time | Built for the workspace | `copilot.ts` | Live Workers AI |
| 19 | Search of past failures | Runbooks only | Built. By words, and by meaning when an embedding model is connected | `pipelines.ts` | |
| 20 | 3D dependency map | Services only | Containers and pipelines added | `scenes`, `service-map.tsx` | Real graphics cards |
| 21 | Pipeline dashboard | Missing | Built | `pages/pipelines.tsx` | |
| 22 | Release comparison | Checks side by side | Built, with a verdict and changed files | `command.ts` | |

## AI, tested with real models

The scores and how to repeat them are in `ml/README.md`.

| Part | Before | Now |
| --- | --- | --- |
| Detection model | Offline comparison only | A trained model runs on every check, beside the rule |
| Failure model | None | A trained model reads every failure log |
| Knowledge search | Words only. It found 4% of reworded questions | Words and meaning. 93% |
| Language model | Never tested with a real model | Tested through the real app with Qwen3-0.6B. Failures are explained automatically |
| Local AI | None | Ollama on the same computer, free and private |

`demo/` runs a real shop with Docker, Prometheus, Grafana and Jenkins. The shop, worker, Docker, Prometheus and Jenkins 2.541.1 were run and broken for real on 27 December 2026. The Grafana container and the demo's Jenkins image were not, because their downloads were blocked in the build environment. Workers AI is still untested.

What these do not do: import runs from before you connect, read Grafana dashboards, run Prometheus queries from the browser, add missing packages, or change workflow files, lockfiles and Dockerfiles.

## Requirement groups

| Group | Code | Tests | Outcome | Not verified |
| --- | --- | --- | --- | --- |
| 03 Visual direction | `packages/ui`, `apps/web/src/components`, `pages` | Browser suite, `docs/screenshots` | Built and reviewed by eye at five widths in two themes | No automated pixel comparison |
| 04 Three.js | `apps/web/src/scenes`, `components/service-map.tsx` | A16 | 3D and SVG versions work, with the same drawer | Real GPUs and phones. Tests used software rendering |
| Pilot Buddy | `apps/web/src/buddy` | `tests/e2e/buddy.spec.ts`, `apps/web/test/buddy.test.ts` | Client-side guide with keyword matching. Its tour has twelve stops and covers the delivery platform. It opens pages, flies to controls and speaks replies with on-device voices, and never changes data | Real GPUs, phones and real voices |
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

1. **Live validation.** Sign-in, probes, alerts and GitHub Apps need real accounts. Workers AI is validated for the public page only. Follow `docs/DEPLOYMENT.md`.
2. **CPU time on Workers Free.** The 10 ms limit is unmeasured. The public AI page has not hit it. Staging starts with one monitor for this reason. Analysing a failure log is now the most likely work to exceed it, followed by large account exports. The log size limit is `KEEP` in `apps/api/src/pipelines.ts`.
3. **Firefox and WebKit.** They were not available where this was built. `ALL_BROWSERS=1` and the CI workflow run the signed-out tests in both. Signed-in tests run only in Chromium: Firefox lacks phone emulation, and WebKit refuses the sign-in cookie over local HTTP.
4. **Assistive technology.** Keyboard paths are tested. No one has used a screen reader on it yet.
5. **Usability test** with five consenting developers. See `docs/USABILITY.md`.
6. **Independent security review.**

## Known limits

- The server stores a key version but cannot rotate the encryption key without owners adding their channels again.
- Read limits are approximate because they are counted in memory.
- Search by meaning needs an embedding model. Without one, about four in ten questions in other words find their runbook.
- Redaction misses unusual secret formats.

## Credentials needed

The steps and the exact permissions for each provider are in `docs/PROVIDERS.md`, which ends with a checklist for real accounts.

Required: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `DATA_ENCRYPTION_KEY`, a D1 database ID and the final origins. Optional groups are in `docs/PROVIDERS.md`.
