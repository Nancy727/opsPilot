# Deployment and rollback

## One address, one command

Double-click `deploy.cmd`, or run `pnpm deploy:live`. It signs in to Cloudflare in your browser, creates the database, builds the site, puts the site and API on one workers.dev address, turns on Workers AI and checks the result. Run it again to publish changes. The first time, Cloudflare also asks you to choose a workers.dev name for your account, and the new address can take a few minutes to answer. The address is saved in `live-link.txt`.

It stays on the free plan. If the AI allowance runs out, answers come from rules until 00:00 UTC. Sign-in is optional and needs a GitHub OAuth app, which the script explains at the end. To take the site down, run `pnpm exec wrangler delete -c wrangler.live.json` in `apps/api`.

The sections below set up staging with separate addresses.

The staging steps have not been run against live accounts yet. Do staging first and record what happens in `IMPLEMENTATION.md`.

## Staging

1. Run `pnpm check` and `pnpm test:e2e` from a clean checkout.
2. In `apps/api`, sign in with `pnpm exec wrangler login`, then run `pnpm exec wrangler d1 create opspilot-staging`.
3. Put the database ID and both origins into the `staging` block of `wrangler.jsonc`.
4. Set the required secrets with `pnpm exec wrangler secret put NAME --env staging`. See [PROVIDERS.md](PROVIDERS.md).
5. Run `pnpm db:migrate:staging`, then `pnpm deploy:staging`, both in `apps/api`.
6. Replace every `REPLACE` origin in `render.yaml`, then create a Render Blueprint from the repository. For Vercel, edit `vercel.json` and set `VITE_API_ORIGIN` in project settings instead.
7. Set the callback URLs to the final origins.

## Smoke test

- [ ] `API/v1/health` answers `ok`, and response headers on the site match `render.yaml`
- [ ] Sign in, cancel sign-in and sign out
- [ ] Verify one service you own, then close every tab for 15 minutes and find three scheduled checks
- [ ] Return HTTP 500 for 10 minutes and receive one alert
- [ ] Restore the service and receive one recovery message
- [ ] Publish, then unpublish the status page and confirm the 404
- [ ] Remove the alert channel and disconnect GitHub
- [ ] Compare D1 rows, CPU time and requests in the Cloudflare dashboard with the estimates in `apps/api/src/quota.ts`
- [ ] Confirm that no provider shows a charge

Staging starts with `MONITOR_CAP` at 1. Raise it to 10 only when CPU time stays under 10 ms per run and daily rows stay under 70% of the allowance.

## Production

Repeat the steps with the top-level configuration, separate credentials and explicit approval from the owner.

## Before a migration

1. Export a backup with `pnpm exec wrangler d1 export opspilot --remote --output backup.sql`. It holds private data, so store it encrypted and delete it when it is no longer needed.
2. Add columns and tables. Do not rename or drop them in the same release.

## Rollback checklist

- [ ] Set `ACTIONS_ENABLED`, `FIXES_ENABLED` and `AI_ENABLED` to `false` and deploy
- [ ] Run `pnpm exec wrangler rollback` to return to the previous Worker version
- [ ] Redeploy the previous site version in Render or Vercel
- [ ] Confirm that `scheduler_health.completed_at` keeps moving in every bucket
- [ ] Check `actions` rows in state `unknown` against GitHub by hand. Never send them again
- [ ] Turn actions back on after that review

Never drop production tables as part of a rollback.
