import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getAllAccounts, getAccount } from "../db/accounts";
import { getSetting } from "../db/settings";
import { buildImapConfig } from "./imapConfigBuilder";
import { ensureFreshToken } from "../oauth/oauthTokenManager";
import { triggerSync } from "../gmail/syncManager";

/**
 * Keeps an IMAP IDLE watcher running per account, so the server announces new
 * mail instead of the app polling for it. The heavy lifting happens in Rust
 * (src-tauri/src/imap/idle.rs); this module decides which accounts get a
 * watcher and turns the resulting events into a sync.
 *
 * The interval sync keeps running underneath as a safety net. IDLE connections
 * can die quietly, and not every server supports IDLE at all.
 */

/**
 * OAuth2 access tokens expire after roughly an hour, and a watcher holds its
 * connection far longer than that, so those accounts get restarted with a fresh
 * token before the old one runs out.
 */
const TOKEN_REFRESH_MS = 50 * 60 * 1000;

let unlistenNewMail: UnlistenFn | null = null;
let unlistenUnsupported: UnlistenFn | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let running = false;

/** Accounts whose server told us it has no IDLE. No point retrying those. */
const unsupportedAccounts = new Set<string>();

async function isPushEnabled(): Promise<boolean> {
  // Default on: the setting only exists to turn the feature off.
  return (await getSetting("imap_push_enabled")) !== "false";
}

/** Start a watcher for one account. Returns false when it was skipped. */
async function startForAccount(accountId: string): Promise<boolean> {
  if (unsupportedAccounts.has(accountId)) return false;

  const account = await getAccount(accountId);
  if (!account || account.provider !== "imap" || !account.is_active) return false;

  try {
    const accessToken =
      account.auth_method === "oauth2" ? await ensureFreshToken(account) : undefined;
    const config = buildImapConfig(account, accessToken ?? undefined);
    await invoke("imap_start_idle", { accountId, config });
    return true;
  } catch (err) {
    console.warn(`Failed to start IMAP push for account ${accountId}:`, err);
    return false;
  }
}

/** Accounts that currently qualify for a watcher. */
async function pushCapableAccountIds(): Promise<string[]> {
  const accounts = await getAllAccounts();
  return accounts
    .filter((a) => a.provider === "imap" && a.is_active)
    .map((a) => a.id)
    .filter((id) => !unsupportedAccounts.has(id));
}

/**
 * Start watching all eligible accounts and wire up the event listeners.
 * Safe to call again; it restarts cleanly.
 */
export async function startIdleWatchers(): Promise<void> {
  if (!(await isPushEnabled())) return;

  await stopIdleWatchers();
  running = true;

  unlistenNewMail = await listen<{ account_id: string }>("velo-imap-new-mail", (event) => {
    const accountId = event.payload.account_id;
    triggerSync([accountId]).catch((err) =>
      console.error(`Sync after IMAP push for ${accountId} failed:`, err),
    );
  });

  unlistenUnsupported = await listen<{ account_id: string }>(
    "velo-imap-idle-unsupported",
    (event) => {
      unsupportedAccounts.add(event.payload.account_id);
    },
  );

  for (const accountId of await pushCapableAccountIds()) {
    await startForAccount(accountId);
  }

  // Re-arm OAuth2 accounts before their access token expires.
  refreshTimer = setInterval(() => {
    void refreshOauthWatchers();
  }, TOKEN_REFRESH_MS);
}

/** Restart watchers for OAuth2 accounts so they get a fresh access token. */
async function refreshOauthWatchers(): Promise<void> {
  if (!running) return;

  const accounts = await getAllAccounts();
  for (const account of accounts) {
    if (
      account.provider === "imap" &&
      account.is_active &&
      account.auth_method === "oauth2" &&
      !unsupportedAccounts.has(account.id)
    ) {
      await startForAccount(account.id);
    }
  }
}

/** Stop all watchers and listeners. */
export async function stopIdleWatchers(): Promise<void> {
  running = false;

  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
  if (unlistenNewMail) {
    unlistenNewMail();
    unlistenNewMail = null;
  }
  if (unlistenUnsupported) {
    unlistenUnsupported();
    unlistenUnsupported = null;
  }

  try {
    await invoke("imap_stop_idle", { accountId: null });
  } catch (err) {
    console.warn("Failed to stop IMAP push watchers:", err);
  }
}

/**
 * Apply a changed "imap_push_enabled" setting without restarting the app.
 */
export async function applyPushSetting(): Promise<void> {
  if (await isPushEnabled()) {
    await startIdleWatchers();
  } else {
    await stopIdleWatchers();
  }
}

/** Reset module state for testing. */
export function _resetForTesting(): void {
  running = false;
  unsupportedAccounts.clear();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  unlistenNewMail = null;
  unlistenUnsupported = null;
}
