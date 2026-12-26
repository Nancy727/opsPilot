-- Pipelines, connectors, container and metric state, fixes and Copilot. Nothing in 0001 is changed.
CREATE TABLE connectors (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('agent','grafana')), name TEXT NOT NULL, secret_hash TEXT NOT NULL UNIQUE, sources TEXT NOT NULL DEFAULT '[]', last_seen_at INTEGER, version TEXT, revoked_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (id, owner_id));
CREATE INDEX connectors_owner ON connectors(owner_id, revoked_at);
CREATE TABLE fix_apps (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, external_id TEXT NOT NULL, account TEXT NOT NULL, permissions TEXT NOT NULL, repositories TEXT NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX fix_apps_external ON fix_apps(external_id) WHERE revoked_at IS NULL;
CREATE INDEX fix_apps_owner ON fix_apps(owner_id);
-- Owner-made links from a Jenkins job, container, metric or alert to a service and, for code fixes, a repository.
CREATE TABLE links (owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('jenkins','container','metric','alert')), key TEXT NOT NULL, monitor_id TEXT REFERENCES monitors(id) ON DELETE CASCADE, repo_ref TEXT REFERENCES repositories(id) ON DELETE SET NULL, PRIMARY KEY (owner_id, kind, key)) WITHOUT ROWID;
CREATE INDEX links_monitor ON links(monitor_id);
CREATE INDEX links_repo ON links(repo_ref);
CREATE TABLE pipeline_runs (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL CHECK (provider IN ('github','jenkins')), source TEXT NOT NULL, repo_ref TEXT REFERENCES repositories(id) ON DELETE CASCADE, connector_id TEXT REFERENCES connectors(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, branch TEXT, sha TEXT, status TEXT NOT NULL CHECK (status IN ('queued','running','completed')), conclusion TEXT, url TEXT, started_at INTEGER, finished_at INTEGER, observed_at INTEGER NOT NULL,
  log_state TEXT NOT NULL DEFAULT 'none' CHECK (log_state IN ('none','pending','ready','unavailable')), log_detail TEXT, log_tries INTEGER NOT NULL DEFAULT 0, UNIQUE (id, owner_id), UNIQUE (owner_id, provider, source, external_id));
CREATE INDEX pipeline_runs_owner ON pipeline_runs(owner_id, observed_at);
CREATE INDEX pipeline_runs_pending ON pipeline_runs(log_state, observed_at) WHERE log_state = 'pending';
CREATE INDEX pipeline_runs_repo ON pipeline_runs(repo_ref);
CREATE TABLE pipeline_jobs (run_id TEXT NOT NULL, owner_id TEXT NOT NULL, external_id TEXT NOT NULL, attempt INTEGER NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, conclusion TEXT, started_at INTEGER, finished_at INTEGER, steps TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (run_id, attempt, external_id), FOREIGN KEY (run_id, owner_id) REFERENCES pipeline_runs(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE TABLE analyses (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL, attempt INTEGER NOT NULL, stage TEXT, step TEXT, signature TEXT, error_text TEXT, excerpt TEXT NOT NULL, excerpt_start INTEGER NOT NULL, error_line INTEGER, total_lines INTEGER NOT NULL, partial INTEGER NOT NULL, redactions INTEGER NOT NULL, report TEXT NOT NULL, engine TEXT NOT NULL CHECK (engine IN ('rules','ai')), fallback_reason TEXT, result TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (run_id, attempt), FOREIGN KEY (run_id, owner_id) REFERENCES pipeline_runs(id, owner_id) ON DELETE CASCADE);
CREATE INDEX analyses_signature ON analyses(owner_id, signature);
CREATE TABLE fixes (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL, engine TEXT NOT NULL CHECK (engine IN ('rules','ai')), title TEXT NOT NULL, rationale TEXT NOT NULL, repo TEXT NOT NULL, repo_id TEXT NOT NULL, branch TEXT NOT NULL, sha TEXT NOT NULL, files TEXT NOT NULL, hunks TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('draft','opening','opened','failed','unknown','dismissed')), approval_hash TEXT, expires_at INTEGER, pr_url TEXT, pr_number INTEGER, detail TEXT, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (run_id, owner_id) REFERENCES pipeline_runs(id, owner_id) ON DELETE CASCADE);
CREATE INDEX fixes_owner ON fixes(owner_id, state, created_at);
CREATE INDEX fixes_run ON fixes(run_id);
CREATE TABLE pipeline_actions (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('github.rerun_failed_jobs','jenkins.rebuild')), external_id TEXT NOT NULL, attempt INTEGER NOT NULL, sha TEXT, approval_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('proposed','approved','executing','accepted','succeeded','failed','unknown','declined','expired','cancelled')), detail TEXT, polls INTEGER NOT NULL DEFAULT 0, next_poll_at INTEGER, history TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (run_id, owner_id) REFERENCES pipeline_runs(id, owner_id) ON DELETE CASCADE);
CREATE INDEX pipeline_actions_run ON pipeline_actions(run_id, created_at);
CREATE INDEX pipeline_actions_poll ON pipeline_actions(state, next_poll_at);
-- One rerun per attempt, however many proposals were made.
CREATE UNIQUE INDEX pipeline_actions_once ON pipeline_actions(run_id, attempt) WHERE state IN ('approved','executing','accepted','succeeded','failed','unknown');
CREATE TABLE containers (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, connector_id TEXT NOT NULL, name TEXT NOT NULL, image TEXT NOT NULL, state TEXT NOT NULL, health TEXT, restarts INTEGER NOT NULL, exit_code INTEGER, oom INTEGER NOT NULL DEFAULT 0, memory_bytes INTEGER, memory_limit INTEGER, started_at INTEGER, bad_since INTEGER, excerpt TEXT, observed_at INTEGER NOT NULL, UNIQUE (connector_id, name), FOREIGN KEY (connector_id, owner_id) REFERENCES connectors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX containers_owner ON containers(owner_id);
-- A series keeps its last 144 points in one row, so an update costs one write.
CREATE TABLE metrics (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, connector_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, query TEXT NOT NULL, unit TEXT NOT NULL, warn_above REAL, points TEXT NOT NULL, last_value REAL, breach_since INTEGER, observed_at INTEGER NOT NULL, UNIQUE (connector_id, key), FOREIGN KEY (connector_id, owner_id) REFERENCES connectors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX metrics_owner ON metrics(owner_id);
CREATE TABLE alerts (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, connector_id TEXT NOT NULL, fingerprint TEXT NOT NULL, name TEXT NOT NULL, summary TEXT NOT NULL, severity TEXT NOT NULL CHECK (severity IN ('critical','warning','info')), state TEXT NOT NULL CHECK (state IN ('firing','resolved')), labels TEXT NOT NULL, url TEXT, starts_at INTEGER NOT NULL, ends_at INTEGER, observed_at INTEGER NOT NULL, UNIQUE (connector_id, fingerprint, starts_at), FOREIGN KEY (connector_id, owner_id) REFERENCES connectors(id, owner_id) ON DELETE CASCADE);
CREATE INDEX alerts_owner ON alerts(owner_id, state, starts_at);
-- Past failures, searchable by term. Text is already redacted.
CREATE TABLE memories (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('incident','pipeline')), ref_id TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, signature TEXT, monitor_id TEXT, resolved INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (id, owner_id), UNIQUE (kind, ref_id));
CREATE INDEX memories_owner ON memories(owner_id, at);
CREATE INDEX memories_signature ON memories(owner_id, signature);
CREATE TABLE memory_terms (owner_id TEXT NOT NULL, term TEXT NOT NULL, memory_id TEXT NOT NULL, PRIMARY KEY (owner_id, term, memory_id), FOREIGN KEY (memory_id, owner_id) REFERENCES memories(id, owner_id) ON DELETE CASCADE) WITHOUT ROWID;
CREATE INDEX memory_terms_memory ON memory_terms(memory_id);
CREATE TABLE conversations (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, subject TEXT, messages TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX conversations_owner ON conversations(owner_id, updated_at);
INSERT INTO pipeline_runs (id, owner_id, provider, source, repo_ref, external_id, attempt, name, branch, sha, status, conclusion, url, observed_at)
  SELECT w.id, w.owner_id, 'github', r.full_name, w.repo_ref, w.run_id, w.attempt, w.workflow, w.branch, w.sha, CASE w.status WHEN 'completed' THEN 'completed' WHEN 'in_progress' THEN 'running' ELSE 'queued' END, w.conclusion, w.url, w.observed_at FROM workflow_runs w JOIN repositories r ON r.id = w.repo_ref;
