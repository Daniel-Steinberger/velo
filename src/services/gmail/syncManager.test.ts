import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock all dependencies before importing the module under test
vi.mock("./tokenManager", () => ({
  getGmailClient: vi.fn(),
}));
vi.mock("./sync", () => ({
  initialSync: vi.fn(),
  deltaSync: vi.fn(),
}));
vi.mock("../db/accounts", () => ({
  getAccount: vi.fn(),
  clearAccountHistoryId: vi.fn(),
}));
vi.mock("../db/settings", () => ({
  getSetting: vi.fn().mockResolvedValue("365"),
}));
vi.mock("../db/threads", () => ({
  getThreadCountForAccount: vi.fn(),
  deleteAllThreadsForAccount: vi.fn(),
}));
vi.mock("../db/messages", () => ({
  deleteAllMessagesForAccount: vi.fn(),
}));
vi.mock("../imap/imapSync", () => ({
  imapInitialSync: vi.fn(),
  imapDeltaSync: vi.fn(),
}));
vi.mock("../db/folderSyncState", () => ({
  clearAllFolderSyncStates: vi.fn(),
}));
vi.mock("../oauth/oauthTokenManager", () => ({
  ensureFreshToken: vi.fn(),
}));
vi.mock("../calendar/providerFactory", () => ({
  hasCalendarSupport: vi.fn().mockResolvedValue(false),
  getCalendarProvider: vi.fn(),
}));
vi.mock("../db/calendars", () => ({
  getVisibleCalendars: vi.fn().mockResolvedValue([]),
  upsertCalendar: vi.fn(),
  updateCalendarSyncToken: vi.fn(),
}));
vi.mock("../db/calendarEvents", () => ({
  upsertCalendarEvent: vi.fn(),
  deleteEventByRemoteId: vi.fn(),
}));

// Import after mocks
import {
  syncAccount,
  startBackgroundSync,
  stopBackgroundSync,
  triggerSync,
  onSyncStatus,
  _resetSyncScopeState,
} from "./syncManager";
import { getSetting } from "../db/settings";
import { imapDeltaSync } from "../imap/imapSync";
import { getAccount } from "../db/accounts";
import { getGmailClient } from "./tokenManager";
import { initialSync, deltaSync } from "./sync";

const mockGetAccount = vi.mocked(getAccount);
const mockGetGmailClient = vi.mocked(getGmailClient);
const mockInitialSync = vi.mocked(initialSync);
const mockDeltaSync = vi.mocked(deltaSync);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeGmailAccount(id: string, historyId: string | null = null) {
  return {
    id,
    email: `${id}@gmail.com`,
    display_name: id,
    avatar_url: null,
    is_active: 1,
    provider: "gmail_api" as const,
    history_id: historyId,
    refresh_token: "tok",
    access_token: "tok",
    token_expiry: Date.now() + 60_000,
    client_id: "cid",
    client_secret: null,
    created_at: new Date().toISOString(),
    imap_host: null,
    imap_port: null,
    imap_security: null,
    smtp_host: null,
    smtp_port: null,
    smtp_security: null,
    auth_method: null,
    imap_password: null,
    imap_username: null,
  };
}

describe("syncManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stopBackgroundSync();
    mockGetGmailClient.mockResolvedValue(
      {} as ReturnType<typeof getGmailClient> extends Promise<infer T>
        ? T
        : never,
    );
    mockInitialSync.mockResolvedValue();
    mockDeltaSync.mockResolvedValue();
  });

  afterEach(() => {
    stopBackgroundSync();
  });

  describe("syncAccount", () => {
    it("runs initial sync for an account without history_id", async () => {
      mockGetAccount.mockResolvedValue(makeGmailAccount("a1"));

      await syncAccount("a1");

      expect(mockInitialSync).toHaveBeenCalledTimes(1);
      expect(mockDeltaSync).not.toHaveBeenCalled();
    });

    it("runs delta sync for an account with history_id", async () => {
      mockGetAccount.mockResolvedValue(makeGmailAccount("a1", "12345"));

      await syncAccount("a1");

      expect(mockDeltaSync).toHaveBeenCalledTimes(1);
      expect(mockInitialSync).not.toHaveBeenCalled();
    });

    it("queues a second account while sync is in progress", async () => {
      const a1 = makeGmailAccount("a1", "100");
      const a2 = makeGmailAccount("a2", "200");

      mockGetAccount.mockImplementation(async (id: string) => {
        if (id === "a1") return a1;
        if (id === "a2") return a2;
        return null;
      });

      // Make first sync slow
      const barrier = new Promise<void>((r) => {
        // Resolve after 50ms
        setTimeout(r, 50);
      });
      let firstCall = true;
      mockDeltaSync.mockImplementation(() => {
        if (firstCall) {
          firstCall = false;
          return barrier;
        }
        return Promise.resolve();
      });

      const first = syncAccount("a1");
      // a2 will be queued since a1 is in progress
      const second = syncAccount("a2");

      await first;
      await second;

      // Both accounts synced (a1 directly, a2 via queue drain)
      expect(mockDeltaSync).toHaveBeenCalledTimes(2);
    });
  });

  describe("startBackgroundSync", () => {
    it("triggers an immediate sync by default", async () => {
      mockGetAccount.mockResolvedValue(makeGmailAccount("a1", "100"));

      startBackgroundSync(["a1"]);

      // Wait for async sync chain to complete
      await wait(50);

      expect(mockDeltaSync).toHaveBeenCalledTimes(1);
    });

    it("skips immediate sync when skipImmediateSync is true", async () => {
      mockGetAccount.mockResolvedValue(makeGmailAccount("a1", "100"));

      startBackgroundSync(["a1"], true);

      // Wait — no sync should have fired (next interval is 15s away)
      await wait(50);

      expect(mockDeltaSync).not.toHaveBeenCalled();
      expect(mockGetAccount).not.toHaveBeenCalled();
    });
  });

  describe("new account sync priority", () => {
    it("new account syncs immediately when background sync skips immediate run", async () => {
      const existingAccount = makeGmailAccount("existing", "100");
      const newAccount = makeGmailAccount("new-acc");

      mockGetAccount.mockImplementation(async (id: string) => {
        if (id === "existing") return existingAccount;
        if (id === "new-acc") return newAccount;
        return null;
      });

      // Simulate the fix: sync new account first, then start background with skipImmediate
      const syncPromise = syncAccount("new-acc");
      startBackgroundSync(["existing", "new-acc"], true);

      await syncPromise;

      // The new account got an initial sync immediately
      expect(mockInitialSync).toHaveBeenCalledTimes(1);
      // No delta sync ran (background timer hasn't fired)
      expect(mockDeltaSync).not.toHaveBeenCalled();
    });

    it("without the fix, new account sync would be blocked by existing account sync", async () => {
      const existingAccount = makeGmailAccount("existing", "100");
      const newAccount = makeGmailAccount("new-acc");

      // Track the order of sync calls
      const syncOrder: string[] = [];

      mockGetAccount.mockImplementation(async (id: string) => {
        if (id === "existing") return existingAccount;
        if (id === "new-acc") return newAccount;
        return null;
      });

      mockDeltaSync.mockImplementation(async () => {
        syncOrder.push("delta-existing");
      });
      mockInitialSync.mockImplementation(async () => {
        syncOrder.push("initial-new");
      });

      // Old behavior: startBackgroundSync first (with immediate sync), then syncAccount
      // This would queue new-acc behind existing account's delta sync
      startBackgroundSync(["existing", "new-acc"]);

      // Wait for both to complete
      await wait(50);

      // existing account's delta sync ran BEFORE new account's initial sync
      expect(syncOrder).toEqual(["delta-existing", "initial-new"]);
    });
  });

  describe("triggerSync", () => {
    it("syncs all provided accounts", async () => {
      const a1 = makeGmailAccount("a1", "100");
      const a2 = makeGmailAccount("a2", "200");

      mockGetAccount.mockImplementation(async (id: string) => {
        if (id === "a1") return a1;
        if (id === "a2") return a2;
        return null;
      });

      await triggerSync(["a1", "a2"]);

      expect(mockDeltaSync).toHaveBeenCalledTimes(2);
    });
  });

  describe("error coercion", () => {
    it("propagates plain string errors from Tauri IPC (not 'Unknown error')", async () => {
      const account = makeGmailAccount("a1", "100");
      mockGetAccount.mockResolvedValue(account);
      // Tauri IPC rejects with a plain string, not an Error instance
      mockDeltaSync.mockRejectedValue("authentication failed for user@test.com");

      const errors: string[] = [];
      const unsub = onSyncStatus((_id, status, _progress, error) => {
        if (status === "error" && error) errors.push(error);
      });

      await syncAccount("a1");
      unsub();

      expect(errors).toHaveLength(1);
      expect(errors[0]).toBe("authentication failed for user@test.com");
      expect(errors[0]).not.toBe("Unknown error");
    });

    it("handles null/undefined errors gracefully", async () => {
      const account = makeGmailAccount("a1", "100");
      mockGetAccount.mockResolvedValue(account);
      mockDeltaSync.mockRejectedValue(null);

      const errors: string[] = [];
      const unsub = onSyncStatus((_id, status, _progress, error) => {
        if (status === "error" && error) errors.push(error);
      });

      await syncAccount("a1");
      unsub();

      expect(errors).toHaveLength(1);
      expect(errors[0]).toBe("Unknown error");
    });
  });
});

describe("split sync intervals", () => {
  const mockGetAccount = vi.mocked(getAccount);
  const mockGetSetting = vi.mocked(getSetting);
  const mockImapDeltaSync = vi.mocked(imapDeltaSync);

  /** Answer each interval setting independently. */
  function withIntervals(inboxSeconds: string, folderSeconds: string) {
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "sync_interval_seconds") return inboxSeconds;
      if (key === "folder_sync_interval_seconds") return folderSeconds;
      if (key === "sync_period_days") return "365";
      return null;
    });
  }

  function makeImapAccount(id: string) {
    return {
      ...makeGmailAccount(id, "1"),
      provider: "imap" as const,
      imap_host: "imap.example.com",
      imap_port: 993,
      imap_security: "ssl",
      smtp_host: "smtp.example.com",
      smtp_port: 465,
      smtp_security: "ssl",
      auth_method: "password",
      imap_password: "pw",
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    stopBackgroundSync();
    _resetSyncScopeState();
    vi.useFakeTimers();
    mockGetAccount.mockResolvedValue(makeImapAccount("imap-1") as never);
    mockImapDeltaSync.mockResolvedValue({ messages: [], threads: [] } as never);
  });

  afterEach(() => {
    stopBackgroundSync();
    vi.useRealTimers();
    mockGetSetting.mockReset();
    mockGetSetting.mockResolvedValue("365");
  });

  it("sweeps every folder on the first run, then only the inbox until the folder interval is due", async () => {
    withIntervals("60", "900");

    startBackgroundSync(["imap-1"]);
    await vi.advanceTimersByTimeAsync(0);

    expect(mockImapDeltaSync).toHaveBeenCalledTimes(1);
    expect(mockImapDeltaSync.mock.calls[0]![2]).toEqual({ inboxOnly: false });

    // Next tick: the folder interval has not elapsed yet
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mockImapDeltaSync).toHaveBeenCalledTimes(2);
    expect(mockImapDeltaSync.mock.calls[1]![2]).toEqual({ inboxOnly: true });
  });

  it("sweeps every folder again once the folder interval has elapsed", async () => {
    withIntervals("60", "300");

    startBackgroundSync(["imap-1"]);
    await vi.advanceTimersByTimeAsync(0);

    // Four inbox-only ticks, then the fifth is due for a full sweep
    await vi.advanceTimersByTimeAsync(60_000 * 5);

    const scopes = mockImapDeltaSync.mock.calls.map((c) => c[2]?.inboxOnly);
    expect(scopes[0]).toBe(false);
    expect(scopes.slice(1, 5)).toEqual([true, true, true, true]);
    expect(scopes[5]).toBe(false);
  });

  it("covers every folder on each tick when the folder interval is not longer than the inbox interval", async () => {
    withIntervals("60", "60");

    startBackgroundSync(["imap-1"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000 * 2);

    const scopes = mockImapDeltaSync.mock.calls.map((c) => c[2]?.inboxOnly);
    expect(scopes.every((s) => s === false)).toBe(true);
    expect(scopes.length).toBeGreaterThanOrEqual(3);
  });

  it("uses the configured inbox interval as the tick rate", async () => {
    withIntervals("300", "900");

    startBackgroundSync(["imap-1"], true);
    await vi.advanceTimersByTimeAsync(0);
    expect(mockImapDeltaSync).not.toHaveBeenCalled();

    // Nothing at the old 60s default
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mockImapDeltaSync).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(240_000);
    expect(mockImapDeltaSync).toHaveBeenCalledTimes(1);
  });

  it("never narrows a sync the user asked for", async () => {
    withIntervals("60", "900");

    startBackgroundSync(["imap-1"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mockImapDeltaSync.mock.calls[1]![2]).toEqual({ inboxOnly: true });

    await triggerSync(["imap-1"]);
    const lastCall = mockImapDeltaSync.mock.calls.at(-1)!;
    expect(lastCall[2]).toEqual({ inboxOnly: false });
  });

  it("stopBackgroundSync prevents a timer that was still being scheduled", async () => {
    withIntervals("60", "900");

    startBackgroundSync(["imap-1"], true);
    stopBackgroundSync();
    await vi.advanceTimersByTimeAsync(60_000 * 3);

    expect(mockImapDeltaSync).not.toHaveBeenCalled();
  });
});
