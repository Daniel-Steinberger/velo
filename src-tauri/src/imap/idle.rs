//! IMAP IDLE support (RFC 2177).
//!
//! Every other IMAP operation in this app opens a connection, runs one command
//! and logs out again. IDLE cannot work that way: it needs a connection that
//! stays open so the server can announce new mail on it. So each account gets
//! one long-lived task here that holds a connection to its INBOX and emits an
//! event whenever the server reports something new. The frontend then runs its
//! normal sync, which uses short-lived connections as before.
//!
//! Only the INBOX is watched. New mail arrives there, and every additional
//! watched folder would cost another connection against the server's limits.
//! The remaining folders keep their interval based sweep.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use async_imap::extensions::idle::IdleResponse;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::task::JoinHandle;

use super::client;
use super::types::ImapConfig;

/// Re-issue IDLE well inside the 30 minute limit recommended by RFC 2177, so
/// the server never drops the connection for being idle too long.
const IDLE_RENEW_SECS: u64 = 29 * 60;

/// Reconnect delays after a dropped connection, in seconds. The last value
/// repeats for further attempts.
const BACKOFF_SECS: [u64; 3] = [60, 300, 900];

/// Running IDLE tasks, keyed by account ID. Managed as Tauri state.
#[derive(Default)]
pub struct IdleTasks(Mutex<HashMap<String, JoinHandle<()>>>);

#[derive(Clone, Serialize)]
struct AccountEvent {
    account_id: String,
}

/// Why an IDLE session ended.
enum SessionEnd {
    /// The server does not advertise IDLE. Retrying would not help.
    Unsupported,
    /// Connection lost or a command failed. Worth retrying.
    Failed(String),
}

/// Delay before reconnect attempt number `attempt` (zero based).
pub fn backoff_secs(attempt: usize) -> u64 {
    BACKOFF_SECS[attempt.min(BACKOFF_SECS.len() - 1)]
}

/// Start watching an account's INBOX. Replaces an existing task for the same
/// account, so calling this twice does not leave two connections behind.
pub fn start(app: AppHandle, state: &IdleTasks, account_id: String, config: ImapConfig) {
    stop(state, &account_id);

    let task_account_id = account_id.clone();
    let handle = tokio::spawn(async move {
        let mut attempt = 0usize;

        loop {
            match run_session(&app, &task_account_id, &config).await {
                SessionEnd::Unsupported => {
                    log::warn!(
                        "IMAP IDLE not supported by {} for account {}, falling back to interval polling",
                        config.host,
                        task_account_id
                    );
                    // Tell the frontend, so it stops trying to start a watcher
                    // for this account on every refresh.
                    let _ = app.emit(
                        "velo-imap-idle-unsupported",
                        AccountEvent {
                            account_id: task_account_id.clone(),
                        },
                    );
                    return;
                }
                SessionEnd::Failed(err) => {
                    let delay = backoff_secs(attempt);
                    log::warn!(
                        "IMAP IDLE for account {} ended: {}. Reconnecting in {}s",
                        task_account_id,
                        err,
                        delay
                    );
                    attempt += 1;
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
            }
        }
    });

    state
        .0
        .lock()
        .expect("IdleTasks mutex poisoned")
        .insert(account_id, handle);
}

/// Stop watching an account, if a task is running for it.
pub fn stop(state: &IdleTasks, account_id: &str) {
    let handle = state
        .0
        .lock()
        .expect("IdleTasks mutex poisoned")
        .remove(account_id);

    if let Some(handle) = handle {
        handle.abort();
        log::debug!("IMAP IDLE stopped for account {account_id}");
    }
}

/// Stop all watchers, for example when the app goes offline or shuts down.
pub fn stop_all(state: &IdleTasks) {
    let handles: Vec<_> = state
        .0
        .lock()
        .expect("IdleTasks mutex poisoned")
        .drain()
        .collect();

    for (account_id, handle) in handles {
        handle.abort();
        log::debug!("IMAP IDLE stopped for account {account_id}");
    }
}

/// Hold one connection and keep re-issuing IDLE until something goes wrong.
/// Returns only when the session cannot continue.
async fn run_session(app: &AppHandle, account_id: &str, config: &ImapConfig) -> SessionEnd {
    let mut session = match client::connect(config).await {
        Ok(session) => session,
        Err(e) => return SessionEnd::Failed(e),
    };

    match session.capabilities().await {
        Ok(caps) => {
            if !caps.has_str("IDLE") {
                let _ = session.logout().await;
                return SessionEnd::Unsupported;
            }
        }
        Err(e) => return SessionEnd::Failed(format!("CAPABILITY failed: {e}")),
    }

    if let Err(e) = session.select("INBOX").await {
        return SessionEnd::Failed(format!("SELECT INBOX failed: {e}"));
    }

    log::info!("IMAP IDLE watching INBOX for account {account_id}");

    loop {
        let mut handle = session.idle();

        if let Err(e) = handle.init().await {
            return SessionEnd::Failed(format!("IDLE failed: {e}"));
        }

        let outcome = {
            // The stop source must stay alive for as long as the future runs,
            // otherwise the idle stream is cancelled immediately.
            let (idle_future, _stop) = handle.wait_with_timeout(Duration::from_secs(IDLE_RENEW_SECS));
            idle_future.await
        };

        match outcome {
            Ok(IdleResponse::NewData(_)) => {
                log::debug!("IMAP IDLE reported new data for account {account_id}");
                let _ = app.emit(
                    "velo-imap-new-mail",
                    AccountEvent {
                        account_id: account_id.to_string(),
                    },
                );
            }
            Ok(IdleResponse::Timeout) => {
                log::debug!("IMAP IDLE renewing for account {account_id}");
            }
            Ok(IdleResponse::ManualInterrupt) => {
                log::debug!("IMAP IDLE interrupted for account {account_id}");
            }
            Err(e) => return SessionEnd::Failed(format!("IDLE wait failed: {e}")),
        }

        // Leave IDLE before issuing anything else, then start the next round.
        session = match handle.done().await {
            Ok(session) => session,
            Err(e) => return SessionEnd::Failed(format!("IDLE DONE failed: {e}")),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_then_caps() {
        assert_eq!(backoff_secs(0), 60);
        assert_eq!(backoff_secs(1), 300);
        assert_eq!(backoff_secs(2), 900);
        // Further attempts stay at the last value instead of growing forever
        assert_eq!(backoff_secs(3), 900);
        assert_eq!(backoff_secs(99), 900);
    }

    #[test]
    fn stopping_an_unknown_account_is_harmless() {
        let state = IdleTasks::default();
        stop(&state, "no-such-account");
        stop_all(&state);
    }
}
