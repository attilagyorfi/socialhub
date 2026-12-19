import type { PoolClient } from "pg";

type Db = { query: PoolClient["query"] };

// A table never disappears again, so only a positive answer is remembered.
let tableSeen = false;

// False only while migration 033 has not run yet. The web app may roll out
// before the worker's pre-deploy migration, so every read and delete of
// access_requests checks first: a missing table would otherwise break the hub,
// the personal export, erasure and retention. Without the table no request
// can exist, so skipping is correct. Any other failure is thrown.
export async function accessRequestsTableExists(db: Db) {
  if (tableSeen) return true;
  const row = (
    await db.query("SELECT to_regclass('access_requests') IS NOT NULL AS ready")
  ).rows[0];
  if (row?.ready === false) return false;
  if (row?.ready === true) tableSeen = true;
  return true;
}
