# Provider setup

Check each provider's current free terms before you start. If one asks for payment, leave it off. Use separate apps, keys and callbacks for staging and production. `API` below is your Worker origin and `APP` is your site origin.

## GitHub sign-in (required)

1. Create a GitHub OAuth App.
2. Set the callback URL to `API/v1/auth/github/callback`.
3. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` with `wrangler secret put`.

## Encryption key (required)

Set `DATA_ENCRYPTION_KEY` to 32 random bytes in base64. The command is in `apps/api/.dev.vars.example`. Creating a monitor fails without it, because replayed responses are stored encrypted.

## GitHub App for evidence (needed for GitHub Actions)

This app brings in workflow runs, failure logs, deployments and the source lines that confirm where an error is.

1. Create a GitHub App with read access to Metadata, Contents, Deployments and Actions.
2. Subscribe to Push, Workflow run and Deployment status.
3. Set the webhook URL to `API/v1/hooks/github` and create a secret.
4. Set the callback URL to `API/v1/integrations/github/callback`, and turn on **Request user authorization (OAuth) during installation**.
5. Generate a private key. Both PKCS#1 and PKCS#8 PEM files work.
6. Set the `GITHUB_APP_*` values and `GITHUB_WEBHOOK_SECRET`.

## GitHub App for retries (optional)

1. Create a second app with read access to Metadata and Contents, and write access to Actions. Use the same callback, webhook URL and secret. Subscribe to Workflow run.
2. Review one public workflow that does not deploy, spend money or change production. Its default branch must be protected.
3. Set `RETRY_ALLOWLIST` to `[{"repo":"owner/name","workflowPath":".github/workflows/diagnostics.yml","sha":"<reviewed 40-character commit>"}]`.
4. Set the `GITHUB_RETRY_APP_*` values and `ACTIONS_ENABLED` to `true`.

A retry is refused as soon as the default branch moves past the reviewed commit. Review the new commit and update the allowlist.

## GitHub App for pull requests (optional)

1. Create a third app with read access to Metadata, and write access to Contents and Pull requests. Use the same callback, and turn on **Request user authorization (OAuth) during installation**. It needs no webhook.
2. Set `GITHUB_FIX_APP_ID`, `GITHUB_FIX_APP_SLUG`, `GITHUB_FIX_APP_CLIENT_ID`, `GITHUB_FIX_APP_CLIENT_SECRET` and `GITHUB_FIX_APP_PRIVATE_KEY`.
3. Set `FIXES_ENABLED` to `true`.
4. Protect your default branch. OpsPilot only creates a branch named `opspilot/fix-…` and a draft pull request, but the permission itself is wider than that.

Private repositories on GitHub's free plan do not support draft pull requests. GitHub refuses the request, and OpsPilot says so.

## Jenkins, Docker and Prometheus (optional)

These are read by the local connector. The operator sets only `CONNECTOR_CAP`, the number of connectors allowed for everyone. The default is 3.

Each owner does this:

1. Open Integrations and choose **Create connector**. Copy the token. It is shown once.
2. Save the settings shown there as `opspilot-connector.json` in the project folder. Git ignores that file.
3. Run `pnpm connector` on a machine that can reach the tools, and leave it running. `node connector/dist/opspilot-connector.mjs settings.json` works without pnpm after a build. Add `--once` for a single round.

| Section | What to provide | Permission needed |
| --- | --- | --- |
| `jenkins` | `url`, `user`, `apiToken` (from your Jenkins user page, under Security), `jobs`, and `allowRebuild` for jobs that may be rebuilt | Overall/Read and Job/Read. Job/Build only for `allowRebuild`. Stage names need the Pipeline Stage View plugin |
| `docker` | Usually nothing. `host` for a TCP endpoint, `include` to limit containers, `logs: true` to send the last lines of a failed container | Access to the Docker socket. That access is powerful, so run the connector as a trusted user |
| `prometheus` | `url`, and up to six `queries` with `key`, `label`, `query`, and optional `unit` and `warnAbove`. Each query must return one number | Read access. `bearerToken`, or `user` and `password`, if your server needs them |

A job rebuild uses the job's default parameters. A job that requires parameters refuses it.

## Grafana alerts (optional)

1. Open Integrations and choose **Create webhook**. Copy the token.
2. In Grafana, add a contact point of type Webhook with the URL `API/v1/hooks/grafana`.
3. In its optional settings, set the authorization scheme to `Bearer` and the credentials to the token.
4. Choose **Test**, then use the contact point in a notification policy. A `severity` label of `critical`, `warning` or `info` sets the colour.

## Telegram (optional)

1. Create a bot with BotFather and set `TELEGRAM_BOT_TOKEN`.
2. Choose a random `TELEGRAM_WEBHOOK_SECRET`.
3. Call the Telegram `setWebhook` method with `url` set to `API/v1/hooks/telegram` and `secret_token` set to that secret.

## Discord (optional)

There is nothing to set up. Each owner pastes a webhook address from their own channel.

## Workers AI (optional)

1. Add `"ai": { "binding": "AI" }` to the environment in `wrangler.jsonc`.
2. Set `AI_ENABLED` to `true` and `AI_MODEL` to a text model that supports JSON mode, such as `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
3. Set `AI_NEURONS_PER_M_INPUT` and `AI_NEURONS_PER_M_OUTPUT` from the price list. In December 2026 that model costs 26668 and 204805. AI stays off without them, because its cost could not be bounded.
4. For search by meaning, set `EMBED_MODEL` to `@cf/baai/bge-small-en-v1.5` and `EMBED_NEURONS_PER_M` to its price, 1841 in December 2026.

OpsPilot stops at 9,000 of the 10,000 free units a day, 40 answers for each person and 150 for everyone.

Each person must also turn AI on in Settings. The consent text lists what is sent. If you change what is sent, raise `AI_CONSENT` in `packages/contracts/src/index.ts`, and everyone is asked again.

## Check it with real accounts

Nothing here has been tested against live providers yet. Work through this list on staging, in order.

| Step | What proves it works |
| --- | --- |
| Sign in with GitHub | You reach the dashboard |
| Connect the evidence app and choose a repository | Integrations shows the repository |
| Push a commit that breaks a build | Pipelines shows the failed run. Its log and line appear within about two minutes |
| Choose **Look for a fix** on a TypeScript “Did you mean” error | The diff matches your file |
| Approve a draft pull request | One draft appears in GitHub, on a new branch |
| Approve a rerun of the reviewed workflow | GitHub shows one new attempt |
| Run the connector with each section | Integrations shows each source as connected |
| Fail a Jenkins job, then approve a rebuild | Jenkins starts one new build |
| Send a test alert from Grafana | Infrastructure shows it |
| Turn AI on and ask Copilot a question | The answer is marked AI-assisted and lists its sources |
| Watch CPU time in the Cloudflare dashboard while a log is analysed | It stays under the 10 ms limit of the free plan |
