# OpsPilot

OpsPilot checks a public health URL every five minutes, records what changed when it fails, and confirms recovery with two healthy scheduled checks. It is a public beta built for free plans.

It has not been validated against live providers yet. [IMPLEMENTATION.md](IMPLEMENTATION.md) lists what was tested and what is pending.

## Run it locally

On Windows, double-click `start-opspilot.cmd`, or press Ctrl+Shift+B in VS Code. It installs what is missing, starts the app and opens your browser. Close the window to stop it.

On other systems you need any recent Node and pnpm 10.28. The project downloads the exact Node version it needs, so your own version does not have to match.

```
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:5173, choose **Start monitoring**, then **Continue as local-developer**. The local build uses a sign-in stub, fake targets and a fake GitHub. It contacts no real service. Safari may refuse the local sign-in cookie on plain HTTP, so use Chrome, Edge or Firefox.

To add sample services, keep `pnpm dev` running and use a second terminal:

```
pnpm seed:demo
```

## Real demo

The demo runs a small shop with real Docker, Prometheus, Grafana and Jenkins, and you break it yourself. It needs Docker Desktop and downloads about 1.5 GB the first time.

1. Start OpsPilot with `start-opspilot.cmd`.
2. Double-click `start-demo.cmd`, or run `pnpm demo`.
3. Open http://localhost:4100, press Break, and watch http://localhost:5173/app.

For AI answers, install Ollama from https://ollama.com/download, run `pnpm ai:setup` (about 2 GB), and allow AI in Settings. The models run on your computer. GitHub stays a local stand-in until you add your own GitHub Apps.

The demo needs a clock that was not moved. After `pnpm seed:demo`, run `pnpm db:reset` first.

## Fictional sample data

The seed moves the local clock forward, so times appear a few hours ahead. `pnpm db:reset` followed by `pnpm db:local` gives you an empty workspace.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Applies local migrations, then starts the API on 8787 and the web app on 5173 |
| `pnpm check` | Lint, types, unit tests, D1 integration tests, builds and bundle checks |
| `pnpm test` | Domain tests and the retrieval evaluation |
| `pnpm test:integration` | API tests in the Workers runtime with real D1 migrations |
| `pnpm test:e2e` | Browser tests. Run `pnpm --filter tests exec playwright install` once first, and stop `pnpm dev` |
| `pnpm build` | OpenAPI file, Worker bundle and static site |
| `pnpm demo`, `pnpm demo:stop` | The real demo below |
| `pnpm ai:setup`, `pnpm ai:test` | Downloads the free local models, and tests them on real failures |
| `pnpm openapi` | Regenerates `docs/openapi.json` |
| `pnpm db:local`, `pnpm db:reset`, `pnpm seed:demo` | Local database tools |

Set `ALL_BROWSERS=1` to add Firefox and WebKit. Set `CHROMIUM_PATH` to use an installed Chromium.

## Connect Jenkins, Docker and Prometheus

Create a connector on the Integrations page, save the settings it shows as `opspilot-connector.json`, then run:

```sh
pnpm connector
```

It only makes outgoing requests. Setup for every provider is in [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Local fixture controls

These routes exist only in `apps/api/dev`, which the production entry point does not import. Send JSON with POST to `http://localhost:8787`:

- `/dev/target` with `{"host":"my-app.onrender.com","status":500,"delayMs":1900,"proof":"token"}` changes a fake target.
- `/dev/advance` with `{"minutes":10}` runs the scheduler for each minute.

## Documents

- [Provider setup](docs/PROVIDERS.md) and [deployment and rollback](docs/DEPLOYMENT.md)
- [Architecture](docs/ARCHITECTURE.md) and [data dictionary](docs/DATA_DICTIONARY.md)
- [Security](SECURITY.md) and [threat model](docs/THREAT_MODEL.md)
- [Operator runbook](docs/RUNBOOK.md) and [usability test plan](docs/USABILITY.md)
- [Detection benchmark](ml/README.md) and [API contract](docs/openapi.json)

Manrope is distributed under the SIL Open Font License 1.1 through `@fontsource-variable/manrope`.
