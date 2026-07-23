import Database from "@tauri-apps/plugin-sql";

let db: Database | null = null;

export async function getDb(): Promise<Database> {
  if (!db) {
    const instance = await Database.load("sqlite:velo.db");
    // Without WAL, readers block writers and vice versa; without a generous
    // busy_timeout, concurrent writers fail immediately with "database is
    // locked" once sqlx's default 5s busy_timeout elapses. Both bite hard
    // during the initial sync, which upserts many messages/threads/labels
    // in quick succession across several folders.
    await instance.execute("PRAGMA journal_mode = WAL", []);
    await instance.execute("PRAGMA busy_timeout = 30000", []);
    db = instance;
  }
  return db;
}

/**
 * Build a dynamic SQL UPDATE statement from a set of field updates.
 * Returns null if no fields to update.
 */
export function buildDynamicUpdate(
  table: string,
  idColumn: string,
  id: unknown,
  fields: [string, unknown][],
): { sql: string; params: unknown[] } | null {
  if (fields.length === 0) return null;

  const sets: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  for (const [column, value] of fields) {
    sets.push(`${column} = $${idx++}`);
    params.push(value);
  }

  params.push(id);
  return {
    sql: `UPDATE ${table} SET ${sets.join(", ")} WHERE ${idColumn} = $${idx}`,
    params,
  };
}

/**
 * Simple async mutex to prevent concurrent SQLite writes.
 * SQLite only supports one writer at a time; overlapping BEGIN/COMMIT/ROLLBACK
 * on the same connection causes "cannot start a transaction within a transaction"
 * errors, and overlapping single-statement writes (plain INSERT/UPDATE/DELETE
 * outside of an explicit transaction) race for SQLite's writer lock and fail
 * with "database is locked" once busy_timeout elapses. Both call shapes queue
 * on this same mutex so they never run concurrently against each other.
 */
let writeQueue: Promise<void> = Promise.resolve();

export function serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
  // Queue this write behind any currently-running one.
  // This serialises all writes without blocking non-transactional reads.
  const prev = writeQueue;
  let resolve!: () => void;
  writeQueue = new Promise<void>((r) => {
    resolve = r;
  });

  return prev
    .catch(() => {
      // previous write errored, that's fine, we can still proceed
    })
    .then(fn)
    .finally(() => {
      resolve(); // always unblock the next queued write
    });
}

export async function withTransaction(fn: (db: Database) => Promise<void>): Promise<void> {
  // NOTE: this does NOT issue real SQL BEGIN/COMMIT anymore. tauri-plugin-sql's
  // execute() acquires a connection from the underlying sqlx pool fresh on
  // every call (see DbPool::execute in tauri-plugin-sql, which calls
  // `pool.execute(query)`, not a pinned connection or `pool.begin()`).
  // With more than one pooled connection (sqlx's default is 10), "BEGIN
  // TRANSACTION" and the later "COMMIT" can land on two *different* physical
  // SQLite connections. The BEGIN'd connection then never sees its matching
  // COMMIT, so its transaction (and SQLite's single writer lock) stays
  // open forever, and every later write anywhere in the app fails with
  // "database is locked" once busy_timeout elapses. That was happening even
  // with the write-queue serialization below in place, since serialization
  // doesn't fix connections that are never released.
  // So this only provides the JS-level serialization (no two callers'
  // statements interleave), not SQL-level atomicity. Callers that need
  // all-or-nothing semantics across multiple statements cannot get that
  // from tauri-plugin-sql without a lower-level API this plugin doesn't
  // expose.
  return serializeWrite(async () => {
    const database = await getDb();
    await fn(database);
  });
}

/**
 * Execute a SELECT query and return the first result or null.
 */
export async function selectFirstBy<T>(
  query: string,
  params: unknown[] = [],
): Promise<T | null> {
  const db = await getDb();
  const rows = await db.select<T[]>(query, params);
  return rows[0] ?? null;
}

/**
 * Execute a COUNT(*) query and return whether any rows exist.
 */
export async function existsBy(
  query: string,
  params: unknown[] = [],
): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ count: number }[]>(query, params);
  return (rows[0]?.count ?? 0) > 0;
}

/**
 * Convert a boolean to SQLite integer (0 or 1).
 */
export function boolToInt(value: boolean | undefined | null): number {
  return value ? 1 : 0;
}
