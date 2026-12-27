# Development

## Run it locally

On Windows, double-click `start-opspilot.cmd`. On other systems:

```
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:5173, choose **Sign in**, then **Continue as local-developer**. The project downloads the exact Node version it needs. The local build uses a sign-in stub, stand-in targets and a stand-in GitHub. Safari may refuse the local sign-in cookie on plain HTTP, so use Chrome, Edge or Firefox.

## Real demo

The demo runs a small shop with real Docker, Prometheus, Grafana and Jenkins, and you break it yourself. It needs Docker Desktop and downloads about 1.5 GB the first time.

1. Start OpsPilot with `start-opspilot.cmd`.
2. Double-click `start-demo.cmd`, or run `pnpm demo`.
3. Open http://localhost:4100, press Break, and watch http://localhost:5173/app.

For AI answers, install Ollama from https://ollama.com/download, run `pnpm ai:setup` (about 2 GB), and allow AI in Settings. The models run on your computer. GitHub stays a local stand-in until you add your own GitHub Apps.

The demo needs a clock that was not moved. After `pnpm seed:demo`, run `pnpm db:reset` first.

## Fictional sample data

Run `pnpm seed:demo` in a second terminal. The seed moves the local clock forward, so times appear a few hours ahead. `pnpm db:reset` followed by `pnpm db:local` gives you an empty workspace.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Applies local migrations, then starts the API on 8787 and the web app on 5173 |
| `pnpm check` | Lint, types, unit tests, D1 integration tests, builds and bundle checks |
| `pnpm test` | Domain tests and the retrieval evaluation |
| `pnpm test:integration` | API tests in the Workers runtime with real D1 migrations |
| `pnpm test:e2e` | Browser tests. Run `pnpm --filter tests exec playwright install` once first, and stop `pnpm dev` |
| `pnpm build` | OpenAPI file, Worker bundle and static site |
| `pnpm deploy:live` | Puts the app online on Cloudflare. `deploy.cmd` does the same with a double-click |
| `pnpm demo`, `pnpm demo:stop` | The real demo above |
| `pnpm ai:setup`, `pnpm ai:test` | Downloads the free local models, and tests them on real failures |
| `pnpm openapi` | Regenerates `docs/openapi.json` |
| `pnpm db:local`, `pnpm db:reset`, `pnpm seed:demo` | Local database tools |

Set `ALL_BROWSERS=1` to add Firefox and WebKit. Set `CHROMIUM_PATH` to use an installed Chromium.

## Connect Jenkins, Docker and Prometheus

Create a connector on the Integrations page, save the settings it shows as `opspilot-connector.json`, then run:

```sh
pnpm connector
```

It only makes outgoing requests. Setup for every provider is in [PROVIDERS.md](PROVIDERS.md).

## Local fixture controls

These routes exist only in `apps/api/dev`, which the production entry point does not import. Send JSON with POST to `http://localhost:8787`:

- `/dev/target` with `{"host":"my-app.onrender.com","status":500,"delayMs":1900,"proof":"token"}` changes a fake target.
- `/dev/advance` with `{"minutes":10}` runs the scheduler for each minute.
