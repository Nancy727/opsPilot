# Architecture

```mermaid
flowchart TD
  UI[Static React client] --> API[Worker HTTP API]
  UI --> Local[Local Web Worker analyser]
  API --> DB[(Cloudflare D1)]
  API --> Auth[GitHub sign-in]
  Hook[GitHub App events] --> API
  Tick[Minute cron] --> Probe[Probe current bucket]
  Probe --> Target[Verified health URL]
  Probe --> DB
  Tick --> Outbox[Outbox dispatcher] --> Channels[Telegram or Discord]
  Tick --> Poll[Action reconciler]
  API --> Retrieve[Owner-scoped retrieval] --> Model[Optional Workers AI]
  API --> Gate[Approval and policy checks] --> GH[Rerun failed jobs]
```

## Code map

| Path | Role |
| --- | --- |
| `packages/domain` | Pure logic: URL policy, slots, incident reducer, detection, redaction, analysers, retrieval, diagnosis, policy, report |
| `packages/contracts` | One route registry that drives server validation, the typed client and OpenAPI |
| `packages/ui` | Tokens, status shapes and form controls |
| `apps/api/src` | Worker: router, handlers, scheduler, probe, outbox, GitHub, actions |
| `apps/api/dev` | Local fixtures. Lint rules and a bundle check keep them out of production |
| `apps/web` | Routes, board, 3D scenes and their SVG equivalents |
| `apps/api/src/pipelines.ts` | Runs, log retrieval, analysis, correlation, recovery and history |
| `apps/api/src/connectors.ts` | Connector and Grafana webhooks, containers, metrics and alerts |
| `apps/api/src/fixes.ts`, `reruns.ts` | Suggested changes, draft pull requests and approved reruns |
| `apps/api/src/command.ts`, `copilot.ts` | Dashboard, release comparison and Copilot |
| `packages/domain/src/logs.ts`, `patch.ts`, `correlate.ts` | Pure logic for reading logs, building edits and linking events |
| `connector` | The program that reads Jenkins, Docker and Prometheus |
| `apps/web/src/buddy` | Pilot Buddy. Add a topic in `registry.ts` with a route and an element ID; a test fails if either does not exist |

## One scheduled check

1. The cron selects the monitors in the current bucket. A monitor's slot comes once every five minutes.
2. A unique `(monitor_id, slot)` row is claimed with a 45-second lease.
3. The probe makes one GET. At most three run at once.
4. The pure reducer computes the next state and events.
5. One D1 batch writes the check, slot, monitor, incident, event, evidence and outbox rows.

D1 has no conditional rollback. The batch therefore writes `NULL` into a `NOT NULL` column when the lease or version does not match, which makes D1 abort every statement in it.

## One failed pipeline

1. GitHub sends a signed webhook. The run is stored and its log is marked as pending.
2. The next cron minute gets a short-lived token for that repository, reads the job results and downloads the end of the failed job's log.
3. The log is redacted, the first real error is found, and source lines are checked against the file at that commit.
4. A 6 KB excerpt, the explanation and a search entry are saved together. The rest of the log is discarded.
5. If the owner asks, the same files are read again to build an exact edit. After approval, a third app opens a draft pull request.

Jenkins differs only at the start: the connector sends the end of the log with the build, already redacted.

## Decisions where the contract left room

| Topic | Choice |
| --- | --- |
| Approval flow | The one-time approval token is returned only when a proposal is created. After a page reload, propose again |
| Retry review | A `review` note clears the block on further retries. No extra route was added |
| First check | Stored as `initial`. It sets the first visible status but never counts in uptime or streaks |
| One failed check during an open outage | Shown as down, because the incident is still open |
| Push events | Stored as `pushed` records that can never read as deployed |
| Throttled target | Checks pause as the target asks, for up to an hour, and those slots count as missing coverage |
| Expired proof | Slots count as unknown, not excluded |
| Extra tables | `monitor_windows`, `cadence`, `idempotency` and `target_blocks` support pauses, slower cadence, replay safety and blocking |
| Extra settings | GitHub App slug and client credentials, a second app for retries, AI unit prices, `ACTIONS_ENABLED` and `RETRY_ALLOWLIST` |
