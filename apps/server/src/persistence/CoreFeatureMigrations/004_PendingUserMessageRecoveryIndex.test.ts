import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("004_PendingUserMessageRecoveryIndex", (it) => {
  it.effect("uses the partial pending user_message index for unread-steers recovery", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();

      const plan = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT thread_id FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND thread_id IN (
            SELECT item.thread_id FROM orchestration_v2_projection_turn_items AS item
            JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
            WHERE item.type = 'user_message' AND item.status = 'pending'
              AND run.status IN ('completed', 'interrupted', 'failed', 'cancelled')
              AND CASE WHEN json_valid(item.payload_json)
                THEN json_extract(item.payload_json, '$.inputIntent') IN ('steer', 'promoted_queued_to_steer')
                ELSE 0 END
          )
      `;
      const details = plan.map((row) => row.detail).join("\n");
      assert.include(details, "orchestration_v2_projection_turn_items_pending_user_message_idx");
      assert.notInclude(details, "orchestration_v2_projection_turn_items_user_message_idx");
    }),
  );
});
