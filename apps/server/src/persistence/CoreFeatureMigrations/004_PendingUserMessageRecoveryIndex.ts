import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// ProjectionStore.getRecoveryThreadIds("unread-steers") checks pending user messages on startup.
// Without this partial index it scans every user_message row in the database to return zero rows.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_pending_user_message_idx
    ON orchestration_v2_projection_turn_items(run_id, thread_id)
    WHERE type = 'user_message' AND status = 'pending'
  `;
});
