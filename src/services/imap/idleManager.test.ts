import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockInvoke = vi.fn();
const listeners = new Map<string, (event: { payload: unknown }) => void>();
const mockUnlisten = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return mockUnlisten;
  }),
}));

vi.mock("../db/accounts", () => ({
  getAllAccounts: vi.fn(),
  getAccount: vi.fn(),
}));

vi.mock("../db/settings", () => ({
  getSetting: vi.fn(),
}));

vi.mock("./imapConfigBuilder", () => ({
  buildImapConfig: vi.fn(() => ({ host: "imap.example.com", port: 993 })),
}));

vi.mock("../oauth/oauthTokenManager", () => ({
  ensureFreshToken: vi.fn(async () => "fresh-token"),
}));

vi.mock("../gmail/syncManager", () => ({
  triggerSync: vi.fn(async () => {}),
}));

import {
  startIdleWatchers,
  stopIdleWatchers,
  applyPushSetting,
  _resetForTesting,
} from "./idleManager";
import { getAllAccounts, getAccount } from "../db/accounts";
import { getSetting } from "../db/settings";
import { ensureFreshToken } from "../oauth/oauthTokenManager";
import { triggerSync } from "../gmail/syncManager";

const mockGetAllAccounts = vi.mocked(getAllAccounts);
const mockGetAccount = vi.mocked(getAccount);
const mockGetSetting = vi.mocked(getSetting);
const mockTriggerSync = vi.mocked(triggerSync);
const mockEnsureFreshToken = vi.mocked(ensureFreshToken);

function makeAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: "acc-imap",
    email: "user@example.com",
    provider: "imap",
    is_active: 1,
    auth_method: "password",
    imap_host: "imap.example.com",
    imap_port: 993,
    imap_security: "ssl",
    imap_password: "secret",
    ...overrides,
  } as never;
}

/** Fire a Tauri event the manager subscribed to. */
function emit(name: string, payload: unknown) {
  const handler = listeners.get(name);
  if (!handler) throw new Error(`No listener registered for ${name}`);
  handler({ payload });
}

describe("idleManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    _resetForTesting();
    mockGetSetting.mockResolvedValue(null); // default: push enabled
    mockGetAllAccounts.mockResolvedValue([makeAccount()]);
    mockGetAccount.mockResolvedValue(makeAccount());
    mockInvoke.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await stopIdleWatchers();
    _resetForTesting();
  });

  it("starts a watcher for active IMAP accounts", async () => {
    await startIdleWatchers();

    expect(mockInvoke).toHaveBeenCalledWith(
      "imap_start_idle",
      expect.objectContaining({ accountId: "acc-imap" }),
    );
  });

  it("does nothing when push is switched off", async () => {
    mockGetSetting.mockResolvedValue("false");

    await startIdleWatchers();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("skips accounts that are not IMAP or not active", async () => {
    mockGetAllAccounts.mockResolvedValue([
      makeAccount({ id: "acc-gmail", provider: "gmail_api" }),
      makeAccount({ id: "acc-off", is_active: 0 }),
    ]);

    await startIdleWatchers();

    const startCalls = mockInvoke.mock.calls.filter((c) => c[0] === "imap_start_idle");
    expect(startCalls).toHaveLength(0);
  });

  it("syncs the account the push event came from", async () => {
    await startIdleWatchers();

    emit("velo-imap-new-mail", { account_id: "acc-imap" });

    expect(mockTriggerSync).toHaveBeenCalledWith(["acc-imap"]);
  });

  it("stops asking for a watcher once the server reported no IDLE support", async () => {
    await startIdleWatchers();
    emit("velo-imap-idle-unsupported", { account_id: "acc-imap" });

    mockInvoke.mockClear();
    await startIdleWatchers();

    const startCalls = mockInvoke.mock.calls.filter((c) => c[0] === "imap_start_idle");
    expect(startCalls).toHaveLength(0);
  });

  it("passes a fresh access token for OAuth2 accounts", async () => {
    const oauthAccount = makeAccount({ auth_method: "oauth2" });
    mockGetAllAccounts.mockResolvedValue([oauthAccount]);
    mockGetAccount.mockResolvedValue(oauthAccount);

    await startIdleWatchers();

    expect(mockEnsureFreshToken).toHaveBeenCalled();
  });

  it("does not fetch a token for password accounts", async () => {
    await startIdleWatchers();
    expect(mockEnsureFreshToken).not.toHaveBeenCalled();
  });

  it("stopIdleWatchers tells the backend to drop every watcher", async () => {
    await startIdleWatchers();
    mockInvoke.mockClear();

    await stopIdleWatchers();

    expect(mockInvoke).toHaveBeenCalledWith("imap_stop_idle", { accountId: null });
  });

  it("keeps working when starting a watcher fails", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("no backend"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(startIdleWatchers()).resolves.toBeUndefined();

    warn.mockRestore();
  });

  it("applyPushSetting starts or stops depending on the setting", async () => {
    mockGetSetting.mockResolvedValue("false");
    await applyPushSetting();
    expect(mockInvoke).toHaveBeenCalledWith("imap_stop_idle", { accountId: null });

    mockInvoke.mockClear();
    mockGetSetting.mockResolvedValue("true");
    await applyPushSetting();
    expect(mockInvoke).toHaveBeenCalledWith(
      "imap_start_idle",
      expect.objectContaining({ accountId: "acc-imap" }),
    );
  });
});
