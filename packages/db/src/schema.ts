/**
 * Versioned migrations (SPEC §13). Append new entries; never edit an applied one.
 * EMBED_DIM must match the local embedding model (paraphrase-multilingual-MiniLM-L12-v2 → 384).
 */
export const EMBED_DIM = 384;

export const MIGRATIONS: string[] = [
  /* 1 — Fase 1 core tables */ `
  CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, repo_path TEXT NOT NULL, created_at TEXT NOT NULL);

  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
    level INTEGER, status TEXT NOT NULL DEFAULT 'todo', module TEXT,
    assigned_model TEXT, manual_override INTEGER NOT NULL DEFAULT 0,
    workflow_slug TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );

  CREATE TABLE runs (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, workflow_slug TEXT, step_index INTEGER,
    role TEXT, provider TEXT NOT NULL, model TEXT NOT NULL, worktree TEXT, session_id TEXT,
    status TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, budget_tokens INTEGER,
    summary TEXT, error TEXT
  );
  CREATE INDEX runs_task ON runs(task_id);

  CREATE TABLE run_output (run_id TEXT NOT NULL, seq INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (run_id, seq));

  CREATE TABLE usage_events (
    id INTEGER PRIMARY KEY, run_id TEXT, task_id TEXT, provider TEXT, model TEXT,
    input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER, cached_tokens INTEGER,
    equiv_cost_usd REAL, at TEXT NOT NULL
  );
  CREATE INDEX usage_task ON usage_events(task_id);

  CREATE TABLE quota_windows (
    provider TEXT NOT NULL, model TEXT NOT NULL, window TEXT NOT NULL,
    used_pct REAL, resets_at TEXT, source TEXT, updated_at TEXT,
    PRIMARY KEY (provider, model, window)
  );

  CREATE TABLE model_prices (model TEXT PRIMARY KEY, input_per_mtok REAL, output_per_mtok REAL, updated_at TEXT);

  CREATE TABLE decisions (id TEXT PRIMARY KEY, task_id TEXT, title TEXT NOT NULL, rationale TEXT NOT NULL, files TEXT, author_model TEXT, at TEXT NOT NULL);
  CREATE TABLE handoffs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, from_model TEXT, to_model TEXT, payload TEXT NOT NULL, ok INTEGER, at TEXT NOT NULL);
  CREATE INDEX handoffs_task ON handoffs(task_id, at);

  CREATE TABLE task_files (task_id TEXT NOT NULL, path TEXT NOT NULL, run_id TEXT, at TEXT NOT NULL, PRIMARY KEY (task_id, path));

  CREATE TABLE memory_chunks (id INTEGER PRIMARY KEY, source TEXT NOT NULL, ref TEXT, text TEXT NOT NULL, at TEXT NOT NULL);
  CREATE INDEX memory_source ON memory_chunks(source, ref);
  CREATE VIRTUAL TABLE memory_fts USING fts5(text, content='memory_chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER memory_ai AFTER INSERT ON memory_chunks BEGIN
    INSERT INTO memory_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER memory_ad AFTER DELETE ON memory_chunks BEGIN
    INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  `,
  /* 2 — runs remember the handoff they started from */ `
  ALTER TABLE runs ADD COLUMN handoff_id TEXT;
  `,
  // 3 · Equivalent API prices (USD per 1M tokens) for CLIs that don't report cost.
  // Gemini API list prices given by the user on 2026-12-14. Editable later in Ajustes.
  `
  INSERT OR IGNORE INTO model_prices (model, input_per_mtok, output_per_mtok, updated_at) VALUES
    ('gemini-4-carbon', 4.00, 20.00, '2026-12-14'),
    ('gemini-4-neon', 3.00, 15.00, '2026-12-14'),
    ('gemini-4-hydrogen', 1.50, 7.50, '2026-12-14');
  `,
  // 4 · Fase 2: quota history for projections (SPEC §8.4) and task classification (§7.1).
  `
  CREATE TABLE quota_samples (provider TEXT NOT NULL, window TEXT NOT NULL, used_pct REAL NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX quota_samples_idx ON quota_samples(provider, window, at);
  ALTER TABLE tasks ADD COLUMN level_reasons TEXT;
  ALTER TABLE tasks ADD COLUMN estimated_tokens INTEGER;
  `,
  // 5 · Fase 3: one row per execution of a flow on a task (SPEC §9). The flow
  // definition is copied in, so editing the YAML never changes a running flow.
  `
  CREATE TABLE workflow_runs (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL, def TEXT NOT NULL,
    step INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, boost REAL NOT NULL DEFAULT 0, note TEXT,
    started_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX workflow_runs_task ON workflow_runs(task_id, started_at);
  ALTER TABLE runs ADD COLUMN workflow_run_id TEXT;
  `,
  // 6 · Fase 4: the city (positions in grid cells, so the map is stable) and the game (SPEC §10, §11).
  // xp_events stores facts; (kind, ref) is unique so a fact can never pay twice.
  `
  CREATE TABLE city_buildings (
    module TEXT PRIMARY KEY, x REAL, y REAL, w REAL, d REAL,
    loc INTEGER, files INTEGER, churn30d INTEGER, floors_earned INTEGER DEFAULT 0, updated_at TEXT
  );
  CREATE TABLE xp_events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, amount INTEGER NOT NULL, ref TEXT, at TEXT NOT NULL, meta TEXT);
  CREATE UNIQUE INDEX xp_events_once ON xp_events(kind, ref);
  CREATE TABLE achievements (id TEXT PRIMARY KEY, progress INTEGER, target INTEGER, unlocked_at TEXT);
  CREATE TABLE weekly_goals (id TEXT, week TEXT, progress INTEGER, target INTEGER, xp INTEGER, claimed_at TEXT, PRIMARY KEY (id, week));
  CREATE TABLE cosmetics (id TEXT PRIMARY KEY, achievement_id TEXT, equipped INTEGER DEFAULT 0);
  `,
  // 7 · Fase 4: Arena, 2–3 models on the same task in parallel; the user picks one (SPEC §9.1, §12.1).
  `
  CREATE TABLE arenas (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, workflow_run_id TEXT, step INTEGER, models TEXT NOT NULL,
    status TEXT NOT NULL, winner_run_id TEXT, base_commit TEXT, stats TEXT, started_at TEXT NOT NULL, ended_at TEXT
  );
  ALTER TABLE runs ADD COLUMN arena_id TEXT;
  `,
  // 8 · pull_request trigger (ADR-0015): open PRs already seen, so each one fires once.
  `
  CREATE TABLE pull_requests (
    number INTEGER PRIMARY KEY, title TEXT, url TEXT, head_oid TEXT, task_id TEXT, flow TEXT, seen_at TEXT NOT NULL
  );
  `,
  // 9 · Plan 2, Fase 5: automatic flows have their own budget; flows and tasks can wait for quota.
  `
  ALTER TABLE workflow_runs ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE workflow_runs ADD COLUMN wait_until TEXT;
  ALTER TABLE tasks ADD COLUMN queued_at TEXT;
  `,
  // 10 · Plan 2, Fase 6: per-step retry counts, agent step_result reports, and seen commits / CI runs.
  `
  ALTER TABLE workflow_runs ADD COLUMN attempts TEXT;
  ALTER TABLE runs ADD COLUMN step_result TEXT;
  CREATE TABLE trigger_seen (
    kind TEXT NOT NULL, ref TEXT NOT NULL, seen_at TEXT NOT NULL,
    PRIMARY KEY (kind, ref)
  );
  `,
  // 11 · Plan 2, Fase 7: project test runs per agent run (7.3) and local PR review drafts (7.5).
  `
  CREATE TABLE test_runs (
    run_id TEXT PRIMARY KEY, ok INTEGER NOT NULL, duration_ms INTEGER NOT NULL, tail TEXT, at TEXT NOT NULL
  );
  CREATE TABLE review_drafts (
    task_id TEXT PRIMARY KEY, summary TEXT NOT NULL, comments TEXT NOT NULL, author_model TEXT, at TEXT NOT NULL
  );
  `,
  // 12 · Plan 3 (City Drill-Down): stable positions per sub-city scope (e.g. "Frontend" or "Frontend/Componentes").
  `
  CREATE TABLE city_sub_buildings (
    scope TEXT NOT NULL,
    module TEXT NOT NULL,
    x REAL, y REAL, w REAL, d REAL,
    loc INTEGER, files INTEGER, churn30d INTEGER,
    updated_at TEXT,
    PRIMARY KEY (scope, module)
  );
  `,
  // 13 · Per-task base branch so tasks can start from, diff against and merge into an existing branch without switching HEAD.
  `
  ALTER TABLE tasks ADD COLUMN base_branch TEXT;
  `,
  // 14 · Plan 5 Fase 16: reusable rule slugs explicitly attached to a task.
  `
  ALTER TABLE tasks ADD COLUMN rule_slugs TEXT;
  `,
  // 15 · Plan 5 Fase 17: per-file code index (files, import edges, FTS) and per-run exploration metrics.
  `
  CREATE TABLE code_files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    path_terms TEXT NOT NULL,
    module TEXT,
    loc INTEGER NOT NULL DEFAULT 0,
    churn30d INTEGER NOT NULL DEFAULT 0,
    is_entry INTEGER NOT NULL DEFAULT 0,
    is_test INTEGER NOT NULL DEFAULT 0,
    doc TEXT,
    symbols TEXT NOT NULL DEFAULT '',
    symbol_terms TEXT NOT NULL DEFAULT '',
    stamp TEXT NOT NULL,
    indexed_at TEXT NOT NULL
  );
  CREATE INDEX code_files_module ON code_files(module);
  CREATE TABLE code_edges (
    from_path TEXT NOT NULL,
    to_path TEXT NOT NULL,
    weight INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (from_path, to_path)
  );
  CREATE INDEX code_edges_to ON code_edges(to_path);
  CREATE VIRTUAL TABLE code_fts USING fts5(path_terms, symbol_terms, doc, content='code_files', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER code_files_ai AFTER INSERT ON code_files BEGIN
    INSERT INTO code_fts(rowid, path_terms, symbol_terms, doc) VALUES (new.id, new.path_terms, new.symbol_terms, new.doc);
  END;
  CREATE TRIGGER code_files_ad AFTER DELETE ON code_files BEGIN
    INSERT INTO code_fts(code_fts, rowid, path_terms, symbol_terms, doc) VALUES ('delete', old.id, old.path_terms, old.symbol_terms, old.doc);
  END;
  CREATE TRIGGER code_files_au AFTER UPDATE ON code_files BEGIN
    INSERT INTO code_fts(code_fts, rowid, path_terms, symbol_terms, doc) VALUES ('delete', old.id, old.path_terms, old.symbol_terms, old.doc);
    INSERT INTO code_fts(rowid, path_terms, symbol_terms, doc) VALUES (new.id, new.path_terms, new.symbol_terms, new.doc);
  END;
  CREATE TABLE run_metrics (
    run_id TEXT PRIMARY KEY,
    task_id TEXT,
    module TEXT,
    graph_injected INTEGER NOT NULL DEFAULT 0,
    graph_files INTEGER NOT NULL DEFAULT 0,
    explore_before_edit INTEGER NOT NULL DEFAULT 0,
    explore_total INTEGER NOT NULL DEFAULT 0,
    tool_total INTEGER NOT NULL DEFAULT 0,
    graph_tool_calls INTEGER NOT NULL DEFAULT 0,
    status TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX run_metrics_task ON run_metrics(task_id);
  `,
  // 16 — Fase 17b: key-file paths injected into each run (building plan overlay).
  `ALTER TABLE run_metrics ADD COLUMN graph_paths TEXT;`,
  // 17 · Fase 18: flow notes as a coded message (JSON Msg); `note` keeps the English text for older readers.
  `ALTER TABLE workflow_runs ADD COLUMN note_msg TEXT;`,
  // 18 · Fase 19: why the router chose a model (JSON RouteStep[]).
  `ALTER TABLE tasks ADD COLUMN route_steps TEXT;`,
  // 19 · Fase 22: one row per error sent to an agent (automation.fix), so the same error is not fixed twice.
  `
  CREATE TABLE automation_jobs (
    error_key TEXT PRIMARY KEY, task_id TEXT NOT NULL, kind TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE INDEX automation_jobs_task ON automation_jobs(task_id);
  `,  // 20 · Fase 26: supervised flows. Per-step worktree snapshots (tree ids) and the stored checkpoint card.
  `
  ALTER TABLE workflow_runs ADD COLUMN supervised INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE workflow_runs ADD COLUMN step_bases TEXT;
  ALTER TABLE workflow_runs ADD COLUMN checkpoint TEXT;
  `,
  // 21 · Fase 27: browser testing. Task address, the login wait of a flow and the agent's report per run.
  `
  ALTER TABLE tasks ADD COLUMN test_url TEXT;
  ALTER TABLE workflow_runs ADD COLUMN browser_launch TEXT;
  ALTER TABLE workflow_runs ADD COLUMN browser_wait TEXT;
  CREATE TABLE browser_reports (
    run_id TEXT PRIMARY KEY, url TEXT NOT NULL, from_repo INTEGER NOT NULL DEFAULT 0, summary TEXT, checks TEXT, at TEXT NOT NULL
  );
  `,
  // 22 · Publish step: the draft of a task's pull request, the person's choices and the last failed attempt.
  `
  CREATE TABLE publish_drafts (
    task_id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, commit_message TEXT NOT NULL, branch TEXT NOT NULL,
    base TEXT, excluded TEXT, failure TEXT, author_model TEXT, at TEXT NOT NULL
  );
  `,
];

/** Created separately: vec0 needs the sqlite-vec extension loaded. */
export const VEC_TABLE = `CREATE VIRTUAL TABLE IF NOT EXISTS memory_vec USING vec0(embedding float[${EMBED_DIM}])`;
