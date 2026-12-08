import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Per-bot read-only Look-around sweep config/state and durable finding dedup table
 * (keyed by agent + dedup key so open or dismissed findings are never re-filed).
 */
export const BotLookAroundMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_look_around (
    agent_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    cron TEXT NOT NULL,
    timezone TEXT NOT NULL,
    stale_pr_days INTEGER NOT NULL DEFAULT 3,
    next_run_at TEXT,
    last_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT 'idle',
    last_error TEXT,
    last_finding_count INTEGER NOT NULL DEFAULT 0,
    last_summary TEXT,
    last_thread_id TEXT,
    updated_at TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE bot_look_around_findings (
    agent_id TEXT NOT NULL,
    dedup_key TEXT NOT NULL,
    task_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (agent_id, dedup_key)
  )`;
  yield* sql`CREATE INDEX bot_look_around_enabled_next ON bot_look_around (next_run_at) WHERE enabled = 1`;
});
