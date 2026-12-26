# Provider setup

Check each provider's current free terms before you start. If one asks for payment, leave it off. Use separate apps, keys and callbacks for staging and production. `API` below is your Worker origin and `APP` is your site origin.

## GitHub sign-in (required)

1. Create a GitHub OAuth App.
2. Set the callback URL to `API/v1/auth/github/callback`.
3. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` with `wrangler secret put`.

## Encryption key (required)

Set `DATA_ENCRYPTION_KEY` to 32 random bytes in base64. The command is in `apps/api/.dev.vars.example`. Creating a monitor fails without it, because replayed responses are stored encrypted.

## GitHub App for evidence (optional)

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

## Telegram (optional)

1. Create a bot with BotFather and set `TELEGRAM_BOT_TOKEN`.
2. Choose a random `TELEGRAM_WEBHOOK_SECRET`.
3. Call the Telegram `setWebhook` method with `url` set to `API/v1/hooks/telegram` and `secret_token` set to that secret.

## Discord (optional)

There is nothing to set up. Each owner pastes a webhook address from their own channel.

## Workers AI (optional)

1. Add `"ai": { "binding": "AI" }` to the environment in `wrangler.jsonc`.
2. Set `AI_ENABLED` to `true` and `AI_MODEL` to a current text model.
3. Set `AI_NEURONS_PER_M_INPUT` and `AI_NEURONS_PER_M_OUTPUT` from that model's price list. AI stays off without them, because its cost could not be bounded.
