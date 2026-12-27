# Data dictionary

Generated from the files in `apps/api/migrations`. Times are UTC epoch milliseconds. Keys and constraints are in the migration.

## users

GitHub identity and preferences.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `github_id` | TEXT | Yes |
| `login` | TEXT | Yes |
| `ai_opt_in` | INTEGER | Yes |
| `alert_label` | TEXT | Yes |
| `consent_version` | TEXT | No |
| `deleted_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## sessions

Hashed bearer sessions.

| Column | Type | Required |
| --- | --- | --- |
| `token_hash` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `auth_time` | INTEGER | Yes |
| `expires_at` | INTEGER | Yes |
| `revoked_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## auth_flows

Single-use sign-in, handoff and installation states.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `secret_hash` | TEXT | Yes |
| `provider_verifier` | TEXT | No |
| `client_challenge` | TEXT | No |
| `browser_hash` | TEXT | No |
| `owner_id` | TEXT | No |
| `return_to` | TEXT | No |
| `expires_at` | INTEGER | Yes |
| `consumed_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## monitors

Services, current state and streaks.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `name` | TEXT | Yes |
| `environment` | TEXT | Yes |
| `url` | TEXT | Yes |
| `host` | TEXT | Yes |
| `expected` | INTEGER | Yes |
| `marker` | TEXT | No |
| `latency_budget_ms` | INTEGER | Yes |
| `status` | TEXT | Yes |
| `bucket` | INTEGER | No |
| `activated_at` | INTEGER | No |
| `verified_until` | INTEGER | No |
| `paused` | INTEGER | Yes |
| `last_slot` | INTEGER | No |
| `fail_streak` | INTEGER | Yes |
| `ok_streak` | INTEGER | Yes |
| `anomaly_streak` | INTEGER | Yes |
| `candidate_first_bad` | INTEGER | No |
| `pending_summary` | INTEGER | Yes |
| `needs_rebaseline` | INTEGER | Yes |
| `last_check_at` | INTEGER | No |
| `last_result` | TEXT | No |
| `last_code` | INTEGER | No |
| `last_latency_ms` | INTEGER | No |
| `last_reason` | TEXT | No |
| `suspended_until` | INTEGER | No |
| `last_manual_at` | INTEGER | No |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## dependencies

Owner-defined links.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `source_id` | TEXT | Yes |
| `target_id` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## challenges

Hashed ownership proofs.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `token_hash` | TEXT | Yes |
| `host` | TEXT | Yes |
| `expires_at` | INTEGER | Yes |
| `accepted_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## probe_slots

One lease for each scheduled slot.

| Column | Type | Required |
| --- | --- | --- |
| `monitor_id` | TEXT | Yes |
| `slot` | INTEGER | Yes |
| `lease_token` | TEXT | Yes |
| `lease_until` | INTEGER | Yes |
| `state` | TEXT | Yes |

## checks

Raw observations.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `slot` | INTEGER | Yes |
| `kind` | TEXT | Yes |
| `result` | TEXT | Yes |
| `code` | INTEGER | No |
| `latency_ms` | INTEGER | No |
| `threshold_ms` | INTEGER | No |
| `anomalous` | INTEGER | Yes |
| `streak_bad` | INTEGER | Yes |
| `reason` | TEXT | Yes |

## monitor_windows

Pauses, excluded from uptime.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `start_at` | INTEGER | Yes |
| `end_at` | INTEGER | No |

## cadence

Shared check interval over time.

| Column | Type | Required |
| --- | --- | --- |
| `from_at` | INTEGER | Yes |
| `minutes` | INTEGER | Yes |

## daily_rollups

Daily totals and latency histogram.

| Column | Type | Required |
| --- | --- | --- |
| `monitor_id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `day` | INTEGER | Yes |
| `expected` | INTEGER | Yes |
| `known` | INTEGER | Yes |
| `ok` | INTEGER | Yes |
| `within_budget` | INTEGER | Yes |
| `streak_free` | INTEGER | Yes |
| `histogram` | TEXT | Yes |
| `incident_minutes` | INTEGER | Yes |

## incidents

One unresolved incident per monitor.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `lifecycle` | TEXT | Yes |
| `severity` | TEXT | Yes |
| `fingerprint` | TEXT | Yes |
| `summary` | TEXT | Yes |
| `first_bad_at` | INTEGER | Yes |
| `detected_at` | INTEGER | Yes |
| `acknowledged_at` | INTEGER | No |
| `recovered_at` | INTEGER | No |
| `confirmed_at` | INTEGER | No |
| `cause` | TEXT | No |
| `snapshot_version` | INTEGER | Yes |
| `review_required` | INTEGER | Yes |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## events

Incident timeline.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `incident_id` | TEXT | Yes |
| `type` | TEXT | Yes |
| `actor` | TEXT | Yes |
| `text` | TEXT | Yes |
| `at` | INTEGER | Yes |

## evidence

Versioned facts shown to people and rules.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `incident_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `safe_excerpt` | TEXT | Yes |
| `url` | TEXT | No |
| `at` | INTEGER | No |
| `snapshot_version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |

## integrations

GitHub installations.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `provider` | TEXT | Yes |
| `external_id` | TEXT | Yes |
| `account` | TEXT | Yes |
| `permissions` | TEXT | Yes |
| `revoked_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## repositories

Selected repositories and their service.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `integration_id` | TEXT | Yes |
| `repo_id` | TEXT | Yes |
| `full_name` | TEXT | Yes |
| `private` | INTEGER | Yes |
| `monitor_id` | TEXT | No |
| `created_at` | INTEGER | Yes |

## deliveries

Webhook receipts.

| Column | Type | Required |
| --- | --- | --- |
| `provider` | TEXT | Yes |
| `external_delivery_id` | TEXT | Yes |
| `received_at` | INTEGER | Yes |

## deployments

Pushes and deployment statuses.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `repo_ref` | TEXT | Yes |
| `monitor_id` | TEXT | No |
| `provider_id` | TEXT | Yes |
| `environment` | TEXT | Yes |
| `branch` | TEXT | No |
| `sha` | TEXT | Yes |
| `state` | TEXT | Yes |
| `url` | TEXT | No |
| `observed_at` | INTEGER | Yes |

## workflow_runs

Workflow outcomes.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `repo_ref` | TEXT | Yes |
| `monitor_id` | TEXT | No |
| `run_id` | TEXT | Yes |
| `attempt` | INTEGER | Yes |
| `workflow` | TEXT | Yes |
| `workflow_path` | TEXT | Yes |
| `branch` | TEXT | Yes |
| `sha` | TEXT | Yes |
| `status` | TEXT | Yes |
| `conclusion` | TEXT | No |
| `url` | TEXT | No |
| `observed_at` | INTEGER | Yes |

## documents

Runbooks and fixes.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `title` | TEXT | Yes |
| `body` | TEXT | Yes |
| `origin` | TEXT | Yes |
| `signature` | TEXT | No |
| `incident_id` | TEXT | No |
| `monitor_id` | TEXT | No |
| `verified` | INTEGER | Yes |
| `archived` | INTEGER | Yes |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## chunks

Searchable sections.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `document_id` | TEXT | Yes |
| `ordinal` | INTEGER | Yes |
| `text` | TEXT | Yes |
| `vec` | TEXT | No |
| `vec_model` | TEXT | No |

## terms

Inverted index, scoped by owner.

| Column | Type | Required |
| --- | --- | --- |
| `owner_id` | TEXT | Yes |
| `term` | TEXT | Yes |
| `chunk_id` | TEXT | Yes |

## diagnoses

Validated diagnoses.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `incident_id` | TEXT | Yes |
| `evidence_version` | INTEGER | Yes |
| `engine` | TEXT | Yes |
| `fallback_reason` | TEXT | No |
| `validated_json` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## actions

Retry proposals and their history.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `incident_id` | TEXT | Yes |
| `integration_id` | TEXT | Yes |
| `repo_id` | TEXT | Yes |
| `repo` | TEXT | Yes |
| `run_id` | TEXT | Yes |
| `run_attempt` | INTEGER | Yes |
| `sha` | TEXT | Yes |
| `workflow` | TEXT | Yes |
| `approval_hash` | TEXT | Yes |
| `snapshot_version` | INTEGER | Yes |
| `expires_at` | INTEGER | Yes |
| `idempotency_key` | TEXT | No |
| `state` | TEXT | Yes |
| `history` | TEXT | Yes |
| `provider_result` | TEXT | No |
| `polls` | INTEGER | Yes |
| `next_poll_at` | INTEGER | No |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## audit

Security-relevant actions.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `actor` | TEXT | Yes |
| `event` | TEXT | Yes |
| `subject` | TEXT | Yes |
| `result` | TEXT | Yes |
| `at` | INTEGER | Yes |

## channels

Alert destinations, encrypted.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `provider` | TEXT | Yes |
| `label` | TEXT | Yes |
| `encrypted_destination` | TEXT | No |
| `key_version` | INTEGER | Yes |
| `destination_hash` | TEXT | No |
| `pairing_hash` | TEXT | No |
| `pairing_expires_at` | INTEGER | No |
| `state` | TEXT | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## outbox

Alert deliveries.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `event_id` | TEXT | Yes |
| `channel_id` | TEXT | Yes |
| `event_type` | TEXT | Yes |
| `incident_id` | TEXT | No |
| `attempt` | INTEGER | Yes |
| `next_at` | INTEGER | No |
| `lease_token` | TEXT | No |
| `lease_until` | INTEGER | No |
| `state` | TEXT | Yes |
| `last_error` | TEXT | No |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## boards

Saved boards.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `name` | TEXT | Yes |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## pins

Ordered cards.

| Column | Type | Required |
| --- | --- | --- |
| `board_id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `resource_type` | TEXT | Yes |
| `resource_id` | TEXT | Yes |
| `sort_order` | INTEGER | Yes |

## status_pages

Public page settings.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `slug` | TEXT | Yes |
| `title` | TEXT | Yes |
| `published` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## public_services

Public names.

| Column | Type | Required |
| --- | --- | --- |
| `page_id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `alias` | TEXT | Yes |
| `sort_order` | INTEGER | Yes |

## maintenance

Planned windows.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `monitor_id` | TEXT | Yes |
| `start_at` | INTEGER | Yes |
| `end_at` | INTEGER | Yes |
| `message` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## public_updates

Owner-written public text.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `page_id` | TEXT | Yes |
| `public_text` | TEXT | Yes |
| `state` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## quotas

Counters by window.

| Column | Type | Required |
| --- | --- | --- |
| `scope` | TEXT | Yes |
| `key` | TEXT | Yes |
| `window` | INTEGER | Yes |
| `used` | INTEGER | Yes |
| `expires_at` | INTEGER | Yes |

## scheduler_health

Heartbeat for each bucket.

| Column | Type | Required |
| --- | --- | --- |
| `bucket` | INTEGER | Yes |
| `started_at` | INTEGER | Yes |
| `completed_at` | INTEGER | No |
| `failure_count` | INTEGER | Yes |
| `last_slot` | INTEGER | No |

## idempotency

Encrypted first responses.

| Column | Type | Required |
| --- | --- | --- |
| `owner_id` | TEXT | Yes |
| `key_hash` | TEXT | Yes |
| `body_hash` | TEXT | Yes |
| `status` | INTEGER | No |
| `response` | TEXT | No |
| `expires_at` | INTEGER | Yes |

## target_blocks

Hosts the operator blocked.

| Column | Type | Required |
| --- | --- | --- |
| `host` | TEXT | Yes |
| `reason` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## connectors

Local connectors and Grafana webhooks. Only a hash of each token is kept.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `name` | TEXT | Yes |
| `secret_hash` | TEXT | Yes |
| `sources` | TEXT | Yes |
| `last_seen_at` | INTEGER | No |
| `version` | TEXT | No |
| `revoked_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## fix_apps

GitHub App installations that may open pull requests.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `external_id` | TEXT | Yes |
| `account` | TEXT | Yes |
| `permissions` | TEXT | Yes |
| `repositories` | TEXT | Yes |
| `revoked_at` | INTEGER | No |
| `created_at` | INTEGER | Yes |

## links

Owner-made links from jobs, containers, metrics and alerts to services.

| Column | Type | Required |
| --- | --- | --- |
| `owner_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `key` | TEXT | Yes |
| `monitor_id` | TEXT | No |
| `repo_ref` | TEXT | No |

## pipeline_runs

Runs from GitHub Actions and Jenkins. Up to 200 for each owner, for 30 days.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `provider` | TEXT | Yes |
| `source` | TEXT | Yes |
| `repo_ref` | TEXT | No |
| `connector_id` | TEXT | No |
| `external_id` | TEXT | Yes |
| `attempt` | INTEGER | Yes |
| `name` | TEXT | Yes |
| `branch` | TEXT | No |
| `sha` | TEXT | No |
| `status` | TEXT | Yes |
| `conclusion` | TEXT | No |
| `url` | TEXT | No |
| `started_at` | INTEGER | No |
| `finished_at` | INTEGER | No |
| `observed_at` | INTEGER | Yes |
| `log_state` | TEXT | Yes |
| `log_detail` | TEXT | No |
| `log_tries` | INTEGER | Yes |

## pipeline_jobs

Jobs or stages of a run.

| Column | Type | Required |
| --- | --- | --- |
| `run_id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `external_id` | TEXT | Yes |
| `attempt` | INTEGER | Yes |
| `position` | INTEGER | Yes |
| `name` | TEXT | Yes |
| `status` | TEXT | Yes |
| `conclusion` | TEXT | No |
| `started_at` | INTEGER | No |
| `finished_at` | INTEGER | No |
| `steps` | TEXT | Yes |

## analyses

A redacted log excerpt and its explanation, one for each attempt.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `run_id` | TEXT | Yes |
| `attempt` | INTEGER | Yes |
| `stage` | TEXT | No |
| `step` | TEXT | No |
| `signature` | TEXT | No |
| `error_text` | TEXT | No |
| `excerpt` | TEXT | Yes |
| `excerpt_start` | INTEGER | Yes |
| `error_line` | INTEGER | No |
| `total_lines` | INTEGER | Yes |
| `partial` | INTEGER | Yes |
| `redactions` | INTEGER | Yes |
| `report` | TEXT | Yes |
| `engine` | TEXT | Yes |
| `fallback_reason` | TEXT | No |
| `result` | TEXT | Yes |
| `created_at` | INTEGER | Yes |

## fixes

Suggested code changes and the pull request that came from each.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `run_id` | TEXT | Yes |
| `engine` | TEXT | Yes |
| `title` | TEXT | Yes |
| `rationale` | TEXT | Yes |
| `repo` | TEXT | Yes |
| `repo_id` | TEXT | Yes |
| `branch` | TEXT | Yes |
| `sha` | TEXT | Yes |
| `files` | TEXT | Yes |
| `hunks` | TEXT | Yes |
| `state` | TEXT | Yes |
| `approval_hash` | TEXT | No |
| `expires_at` | INTEGER | No |
| `pr_url` | TEXT | No |
| `pr_number` | INTEGER | No |
| `detail` | TEXT | No |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## pipeline_actions

Approved reruns.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `run_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `external_id` | TEXT | Yes |
| `attempt` | INTEGER | Yes |
| `sha` | TEXT | No |
| `approval_hash` | TEXT | Yes |
| `expires_at` | INTEGER | Yes |
| `state` | TEXT | Yes |
| `detail` | TEXT | No |
| `polls` | INTEGER | Yes |
| `next_poll_at` | INTEGER | No |
| `history` | TEXT | Yes |
| `version` | INTEGER | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |

## containers

Latest state of each container.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `connector_id` | TEXT | Yes |
| `name` | TEXT | Yes |
| `image` | TEXT | Yes |
| `state` | TEXT | Yes |
| `health` | TEXT | No |
| `restarts` | INTEGER | Yes |
| `exit_code` | INTEGER | No |
| `oom` | INTEGER | Yes |
| `memory_bytes` | INTEGER | No |
| `memory_limit` | INTEGER | No |
| `started_at` | INTEGER | No |
| `bad_since` | INTEGER | No |
| `excerpt` | TEXT | No |
| `observed_at` | INTEGER | Yes |

## metrics

Latest value and up to 144 readings for each Prometheus query.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `connector_id` | TEXT | Yes |
| `key` | TEXT | Yes |
| `label` | TEXT | Yes |
| `query` | TEXT | Yes |
| `unit` | TEXT | Yes |
| `warn_above` | REAL | No |
| `points` | TEXT | Yes |
| `last_value` | REAL | No |
| `breach_since` | INTEGER | No |
| `observed_at` | INTEGER | Yes |

## alerts

Grafana alerts.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `connector_id` | TEXT | Yes |
| `fingerprint` | TEXT | Yes |
| `name` | TEXT | Yes |
| `summary` | TEXT | Yes |
| `severity` | TEXT | Yes |
| `state` | TEXT | Yes |
| `labels` | TEXT | Yes |
| `url` | TEXT | No |
| `starts_at` | INTEGER | Yes |
| `ends_at` | INTEGER | No |
| `observed_at` | INTEGER | Yes |

## memories

Past failures that can be searched.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `kind` | TEXT | Yes |
| `ref_id` | TEXT | Yes |
| `title` | TEXT | Yes |
| `text` | TEXT | Yes |
| `signature` | TEXT | No |
| `monitor_id` | TEXT | No |
| `resolved` | INTEGER | Yes |
| `at` | INTEGER | Yes |
| `vec` | TEXT | No |
| `vec_model` | TEXT | No |

## memory_terms

Search index for past failures.

| Column | Type | Required |
| --- | --- | --- |
| `owner_id` | TEXT | Yes |
| `term` | TEXT | Yes |
| `memory_id` | TEXT | Yes |

## conversations

Copilot conversations.

| Column | Type | Required |
| --- | --- | --- |
| `id` | TEXT | Yes |
| `owner_id` | TEXT | Yes |
| `title` | TEXT | Yes |
| `subject` | TEXT | No |
| `messages` | TEXT | Yes |
| `created_at` | INTEGER | Yes |
| `updated_at` | INTEGER | Yes |
