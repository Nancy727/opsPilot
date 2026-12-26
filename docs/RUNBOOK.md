# Operator runbook

## Checks have stopped

1. Read `scheduler_health`. If `completed_at` is old in every bucket, look at the cron trigger and Worker errors in Cloudflare.
2. Read `quotas` where `scope='usage'`. At 100% the scheduler stops probing until 00:00 UTC on purpose.
3. If D1 rejects queries, the daily row limit is probably used. Do not enable billing. Lower `MONITOR_CAP` and wait for the reset.

Services show as unknown during this time. That is correct.

## Many services go down together

Suspect the probe location before the services. Check Cloudflare's status page and one target by hand.

## Alerts fail

Read `outbox.last_error`. HTTP 401, 403 and 404 mean the owner must add the channel again. Other failures are retried after 1, 5 and 15 minutes.

## A retry shows as unknown

Open the run in GitHub. Do not repeat the request for the owner. After 12 checks the action stays unknown and the owner records a review.

## Someone reports unwanted requests

Add the host to `target_blocks`, delete the monitor, and reply with what was stopped.

## Retention

| Data | Kept |
| --- | --- |
| Checks | 7 days, and only after their daily totals exist |
| Daily totals, audit, deliveries, deployments, runs | 90 days |
| Resolved incidents with evidence and diagnoses | 90 days, up to the latest 50 for each owner |
| Webhook receipts | 7 days |
| Expired sessions, sign-in flows and limits | Removed hourly |
| Deleted accounts | Access ends at once. Rows are removed in batches every 10 minutes |

D1 Time Travel can restore earlier states for a period set by Cloudflare, including deleted rows.
