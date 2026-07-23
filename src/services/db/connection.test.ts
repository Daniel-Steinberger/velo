import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// Mock Database before importing module under test
const mockExecute = vi.fn();
const mockSelect = vi.fn();
const mockDb = { execute: mockExecute, select: mockSelect };

vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: vi.fn(() => Promise.resolve(mockDb)),
  },
}));

// Use dynamic import so mocks are in place
const { withTransaction, getDb } = await import("./connection");

// getDb() runs its one-time WAL/busy_timeout PRAGMA setup on first call and
// caches the connection afterwards. Warm it up here so the PRAGMA calls
// don't pollute the exact call-order assertions in the tests below.
beforeAll(async () => {
  mockExecute.mockResolvedValue(undefined);
  await getDb();
});

describe("withTransaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExecute.mockResolvedValue(undefined);
  });

  // withTransaction no longer issues SQL BEGIN/COMMIT/ROLLBACK: tauri-plugin-sql's
  // execute() acquires a connection from the underlying pool fresh on every
  // call, so separate BEGIN/COMMIT execute() calls can land on two different
  // physical SQLite connections, so the BEGIN'd one then never sees its COMMIT
  // and holds SQLite's writer lock forever, breaking every later write with
  // "database is locked". It now only serialises callbacks via the write queue.

  it("runs the callback with the db instance", async () => {
    const db = await getDb();
    let received: unknown;

    await withTransaction(async (d) => {
      received = d;
    });

    expect(received).toBe(db);
  });

  it("propagates callback errors", async () => {
    await expect(
      withTransaction(async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");
  });

  it("serialises concurrent transactions via mutex", async () => {
    const executionLog: string[] = [];

    // Launch two transactions concurrently
    const tx1 = withTransaction(async () => {
      executionLog.push("tx1-start");
      // Simulate async work
      await new Promise((r) => setTimeout(r, 10));
      executionLog.push("tx1-done");
    });

    const tx2 = withTransaction(async () => {
      executionLog.push("tx2-start");
    });

    await Promise.all([tx1, tx2]);

    // tx1 should fully complete before tx2 starts
    expect(executionLog).toEqual(["tx1-start", "tx1-done", "tx2-start"]);
  });

  it("unblocks next transaction even if current one fails", async () => {
    // First transaction fails
    const tx1 = withTransaction(async () => {
      throw new Error("tx1 failed");
    }).catch(() => {
      /* expected */
    });

    // Second transaction should still run
    let tx2Ran = false;
    const tx2 = withTransaction(async () => {
      tx2Ran = true;
    });

    await Promise.all([tx1, tx2]);

    expect(tx2Ran).toBe(true);
  });
});

describe("getDb", () => {
  it("returns the same instance on repeated calls", async () => {
    const db1 = await getDb();
    const db2 = await getDb();
    expect(db1).toBe(db2);
  });
});
