-- UTC integer timestamps in epoch milliseconds. Migrations are append-only.
CREATE TABLE users (id TEXT PRIMARY KEY, github_id TEXT NOT NULL UNIQUE, login TEXT NOT NULL, ai_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (ai_opt_in IN (0,1)), alert_label TEXT NOT NULL DEFAULT 'service' CHECK (alert_label IN ('alias','service')), consent_version TEXT, deleted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX users_deleted ON users(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, auth_time INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX sessions_owner ON sessions(owner_id);
CREATE TABLE auth_flows (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('login','handoff','github','github_retry')), secret_hash TEXT NOT NULL UNIQUE, provider_verifier TEXT, client_challenge TEXT, browser_hash TEXT, owner_id TEXT REFERENCES users(id) ON DELETE CASCADE, return_to TEXT, expires_at INTEGER NOT NULL, consumed_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE monitors (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, environment TEXT NOT NULL CHECK (environment IN ('production','staging','development')),
  url TEXT NOT NULL, host TEXT NOT NULL, expected INTEGER NOT NULL DEFAULT 0, marker TEXT, latency_budget_ms INTEGER NOT NULL DEFAULT 1000,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown','healthy','suspect','degraded','down','recovering')),
  bucket INTEGER CHECK (bucket BETWEEN 0 AND 4), activated_at INTEGER, verified_until INTEGER, paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
  last_slot INTEGER, fail_streak INTEGER NOT NULL DEFAULT 0, ok_streak INTEGER NOT NULL DEFAULT 0, anomaly_streak INTEGER NOT NULL DEFAULT 0, candidate_first_bad INTEGER, pending_summary INTEGER NOT NULL DEFAULT 0, needs_rebaseline INTEGER NOT NULL DEFAULT 0,
  last_check_at INTEGER, last_result TEXT, last_code INTEGER, last_latency_ms INTEGER, last_reason TEXT, suspended_until INTEGER, last_manual_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE INDEX monitors_bucket ON monitors(bucket, paused);
CREATE INDEX monitors_owner ON monitors(owner_id, created_at);
CREATE TABLE dependencies (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, source_id TEXT NOT NULL, target_id TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (source_id, target_id), CHECK (source_id <> target_id), FOREIGN KEY (source_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE, FOREIGN KEY (target_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE);
CREATE TABLE challenges (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, token_hash TEXT NOT NULL, host TEXT NOT NULL, expires_at INTEGER NOT NULL, accepted_at INTEGER, created_at INTEGER NOT NULL, FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX challenges_monitor ON challenges(monitor_id, created_at);
CREATE TABLE probe_slots (monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE, slot INTEGER NOT NULL, lease_token TEXT NOT NULL, lease_until INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('leased','done')), PRIMARY KEY (monitor_id, slot)) WITHOUT ROWID;
CREATE TABLE checks (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, slot INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('scheduled','manual','initial','maintenance')), result TEXT NOT NULL CHECK (result IN ('ok','fail','unknown','throttled')), code INTEGER, latency_ms INTEGER, threshold_ms INTEGER, anomalous INTEGER NOT NULL DEFAULT 0, streak_bad INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL, FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE INDEX checks_monitor_slot ON checks(monitor_id, slot);
CREATE UNIQUE INDEX checks_one_per_slot ON checks(monitor_id, slot) WHERE kind = 'scheduled';
CREATE TABLE monitor_windows (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('paused','suspended','throttled')), start_at INTEGER NOT NULL, end_at INTEGER, FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX windows_monitor ON monitor_windows(monitor_id, start_at);
CREATE TABLE cadence (from_at INTEGER PRIMARY KEY, minutes INTEGER NOT NULL CHECK (minutes IN (5,10,15)));
INSERT INTO cadence VALUES (0, 5);
CREATE TABLE daily_rollups (monitor_id TEXT NOT NULL, owner_id TEXT NOT NULL, day INTEGER NOT NULL, expected INTEGER NOT NULL, known INTEGER NOT NULL, ok INTEGER NOT NULL, within_budget INTEGER NOT NULL, streak_free INTEGER NOT NULL, histogram TEXT NOT NULL, incident_minutes INTEGER NOT NULL, PRIMARY KEY (monitor_id, day), CHECK (ok <= known), FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE TABLE incidents (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, lifecycle TEXT NOT NULL CHECK (lifecycle IN ('open','acknowledged','recovering','resolved')), severity TEXT NOT NULL CHECK (severity IN ('critical','warning')), fingerprint TEXT NOT NULL, summary TEXT NOT NULL,
  first_bad_at INTEGER NOT NULL, detected_at INTEGER NOT NULL, acknowledged_at INTEGER, recovered_at INTEGER, confirmed_at INTEGER, cause TEXT, snapshot_version INTEGER NOT NULL DEFAULT 1, review_required INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE (id, owner_id), FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE);
CREATE UNIQUE INDEX incidents_one_active ON incidents(monitor_id) WHERE lifecycle <> 'resolved';
CREATE INDEX incidents_owner ON incidents(owner_id, lifecycle, detected_at);
CREATE INDEX incidents_monitor ON incidents(monitor_id, detected_at);
CREATE TABLE events (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, incident_id TEXT NOT NULL, type TEXT NOT NULL, actor TEXT NOT NULL CHECK (actor IN ('system','owner','github')), text TEXT NOT NULL, at INTEGER NOT NULL, FOREIGN KEY (incident_id, owner_id) REFERENCES incidents(id, owner_id) ON DELETE CASCADE);
CREATE INDEX events_incident ON events(incident_id, at);
CREATE TABLE evidence (id TEXT NOT NULL, owner_id TEXT NOT NULL, incident_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('check','threshold','deployment','workflow','excerpt','knowledge')), safe_excerpt TEXT NOT NULL, url TEXT, at INTEGER, snapshot_version INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (incident_id, id), FOREIGN KEY (incident_id, owner_id) REFERENCES incidents(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE TABLE integrations (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL CHECK (provider IN ('github','github_retry')), external_id TEXT NOT NULL, account TEXT NOT NULL, permissions TEXT NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE UNIQUE INDEX integrations_external ON integrations(provider, external_id) WHERE revoked_at IS NULL;
CREATE INDEX integrations_owner ON integrations(owner_id);
CREATE TABLE repositories (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, integration_id TEXT NOT NULL, repo_id TEXT NOT NULL, full_name TEXT NOT NULL, private INTEGER NOT NULL, monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, UNIQUE (integration_id, repo_id), UNIQUE (id, owner_id), FOREIGN KEY (integration_id, owner_id) REFERENCES integrations(id, owner_id) ON DELETE CASCADE);
CREATE INDEX repositories_repo ON repositories(repo_id);
CREATE TABLE deliveries (provider TEXT NOT NULL, external_delivery_id TEXT NOT NULL, received_at INTEGER NOT NULL, PRIMARY KEY (provider, external_delivery_id)) WITHOUT ROWID;
CREATE INDEX deliveries_received ON deliveries(received_at);
CREATE TABLE deployments (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, repo_ref TEXT NOT NULL, monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL, provider_id TEXT NOT NULL, environment TEXT NOT NULL, branch TEXT, sha TEXT NOT NULL, state TEXT NOT NULL, url TEXT, observed_at INTEGER NOT NULL, UNIQUE (repo_ref, provider_id), FOREIGN KEY (repo_ref, owner_id) REFERENCES repositories(id, owner_id) ON DELETE CASCADE);
CREATE INDEX deployments_repo ON deployments(repo_ref, observed_at);
CREATE INDEX deployments_monitor ON deployments(monitor_id, observed_at);
CREATE INDEX deployments_owner ON deployments(owner_id, observed_at);
CREATE TABLE workflow_runs (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, repo_ref TEXT NOT NULL, monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL, run_id TEXT NOT NULL, attempt INTEGER NOT NULL, workflow TEXT NOT NULL, workflow_path TEXT NOT NULL, branch TEXT NOT NULL, sha TEXT NOT NULL, status TEXT NOT NULL, conclusion TEXT, url TEXT, observed_at INTEGER NOT NULL, UNIQUE (repo_ref, run_id), FOREIGN KEY (repo_ref, owner_id) REFERENCES repositories(id, owner_id) ON DELETE CASCADE);
CREATE INDEX runs_owner ON workflow_runs(owner_id, observed_at);
CREATE TABLE documents (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('runbook','incident_fix','analysis')), signature TEXT, incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL, monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL, verified INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE INDEX documents_owner ON documents(owner_id, updated_at);
CREATE TABLE chunks (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, document_id TEXT NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE (id, owner_id), FOREIGN KEY (document_id, owner_id) REFERENCES documents(id, owner_id) ON DELETE CASCADE);
CREATE INDEX chunks_document ON chunks(document_id);
CREATE TABLE terms (owner_id TEXT NOT NULL, term TEXT NOT NULL, chunk_id TEXT NOT NULL, PRIMARY KEY (owner_id, term, chunk_id), FOREIGN KEY (chunk_id, owner_id) REFERENCES chunks(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE INDEX terms_chunk ON terms(chunk_id);
CREATE TABLE diagnoses (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, incident_id TEXT NOT NULL, evidence_version INTEGER NOT NULL, engine TEXT NOT NULL CHECK (engine IN ('rules','ai')), fallback_reason TEXT, validated_json TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY (incident_id, owner_id) REFERENCES incidents(id, owner_id) ON DELETE CASCADE);
CREATE INDEX diagnoses_incident ON diagnoses(incident_id, created_at);
CREATE TABLE actions (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, incident_id TEXT NOT NULL, integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE, repo_id TEXT NOT NULL, repo TEXT NOT NULL, run_id TEXT NOT NULL, run_attempt INTEGER NOT NULL, sha TEXT NOT NULL, workflow TEXT NOT NULL, approval_hash TEXT NOT NULL, snapshot_version INTEGER NOT NULL, expires_at INTEGER NOT NULL, idempotency_key TEXT, state TEXT NOT NULL CHECK (state IN ('proposed','approved','executing','accepted','succeeded','failed','unknown','declined','expired','cancelled')), history TEXT NOT NULL, provider_result TEXT, polls INTEGER NOT NULL DEFAULT 0, next_poll_at INTEGER, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (incident_id, owner_id) REFERENCES incidents(id, owner_id) ON DELETE CASCADE);
CREATE INDEX actions_incident ON actions(incident_id, created_at);
CREATE INDEX actions_poll ON actions(state, next_poll_at);
CREATE UNIQUE INDEX actions_one_execution ON actions(repo_id, run_id, run_attempt) WHERE state IN ('approved','executing','accepted','succeeded','failed','unknown');
CREATE TABLE audit (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, actor TEXT NOT NULL, event TEXT NOT NULL, subject TEXT NOT NULL, result TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX audit_owner ON audit(owner_id, at);
CREATE TABLE channels (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL CHECK (provider IN ('telegram','discord')), label TEXT NOT NULL, encrypted_destination TEXT, key_version INTEGER NOT NULL DEFAULT 1, destination_hash TEXT, pairing_hash TEXT, pairing_expires_at INTEGER, state TEXT NOT NULL CHECK (state IN ('pairing','awaiting_confirmation','active','disabled','revoked')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE INDEX channels_owner ON channels(owner_id, state);
CREATE TABLE outbox (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, event_id TEXT NOT NULL, channel_id TEXT NOT NULL, event_type TEXT NOT NULL, incident_id TEXT, attempt INTEGER NOT NULL DEFAULT 0, next_at INTEGER, lease_token TEXT, lease_until INTEGER, state TEXT NOT NULL CHECK (state IN ('pending','sending','sent','failed','cancelled')), last_error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (event_id, channel_id), FOREIGN KEY (channel_id, owner_id) REFERENCES channels(id, owner_id) ON DELETE CASCADE);
CREATE INDEX outbox_due ON outbox(state, next_at);
CREATE INDEX outbox_channel ON outbox(channel_id, created_at);
CREATE TABLE boards (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE INDEX boards_owner ON boards(owner_id, created_at);
CREATE TABLE pins (board_id TEXT NOT NULL, owner_id TEXT NOT NULL, resource_type TEXT NOT NULL CHECK (resource_type IN ('monitor','incident','document','deployment')), resource_id TEXT NOT NULL, sort_order INTEGER NOT NULL, PRIMARY KEY (board_id, resource_type, resource_id), FOREIGN KEY (board_id, owner_id) REFERENCES boards(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE TABLE status_pages (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE TABLE public_services (page_id TEXT NOT NULL, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, alias TEXT NOT NULL, sort_order INTEGER NOT NULL, PRIMARY KEY (page_id, monitor_id), FOREIGN KEY (page_id, owner_id) REFERENCES status_pages(id, owner_id) ON DELETE CASCADE, FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE TABLE maintenance (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, monitor_id TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL, CHECK (end_at > start_at), FOREIGN KEY (monitor_id, owner_id) REFERENCES monitors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX maintenance_monitor ON maintenance(monitor_id, start_at);
CREATE INDEX maintenance_owner ON maintenance(owner_id, start_at);
CREATE TABLE public_updates (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, page_id TEXT NOT NULL, public_text TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY (page_id, owner_id) REFERENCES status_pages(id, owner_id) ON DELETE CASCADE);
CREATE INDEX updates_page ON public_updates(page_id, created_at);
CREATE TABLE quotas (scope TEXT NOT NULL, key TEXT NOT NULL, window INTEGER NOT NULL, used INTEGER NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (scope, key, window)) WITHOUT ROWID;
CREATE TABLE scheduler_health (bucket INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, completed_at INTEGER, failure_count INTEGER NOT NULL DEFAULT 0, last_slot INTEGER);
CREATE TABLE idempotency (owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key_hash TEXT NOT NULL, body_hash TEXT NOT NULL, status INTEGER, response TEXT, expires_at INTEGER NOT NULL, PRIMARY KEY (owner_id, key_hash)) WITHOUT ROWID;
CREATE TABLE target_blocks (host TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at INTEGER NOT NULL) WITHOUT ROWID;
