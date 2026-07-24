import { error as backendError, warn as backendWarn } from "@tauri-apps/plugin-log";

/**
 * Frontend log bridge.
 *
 * A Tauri webview's console.* output goes to the WebKit devtools console, not
 * to the process stdout or the app log file. That means errors caught in the
 * frontend (database/sync failures shown in the status bar, for example) are
 * invisible when running the app from a terminal or when reading the log file.
 *
 * This forwards frontend errors and warnings to the Rust logger via
 * tauri-plugin-log, so they land in the same targets (stdout + the app log
 * directory) as the backend's own logs. Console output is preserved for
 * devtools; we only mirror it, never replace it.
 *
 * Only error and warn are forwarded on purpose: info/debug console output from
 * the UI would flood the log file without much value.
 */

let installed = false;

function formatArg(arg: unknown): string {
  if (arg instanceof Error) {
    return arg.stack ?? `${arg.name}: ${arg.message}`;
  }
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function formatArgs(args: unknown[]): string {
  return args.map(formatArg).join(" ");
}

function forward(level: "error" | "warn", message: string): void {
  const fn = level === "error" ? backendError : backendWarn;
  // Never let logging throw or reject into the caller. The backend call is
  // async (a Tauri invoke) and does not touch console.*, so mirroring
  // console.error here cannot recurse.
  Promise.resolve()
    .then(() => fn(`[ui] ${message}`))
    .catch(() => {});
}

/**
 * Install the bridge once, as early as possible in each webview. Mirrors
 * console.error/console.warn to the backend logger and also forwards
 * uncaught errors and unhandled promise rejections (e.g. a rejected DB
 * query that only ever surfaced as a UI message).
 */
export function installLogBridge(): void {
  if (installed) return;
  installed = true;

  const originalError = console.error.bind(console);
  const originalWarn = console.warn.bind(console);

  console.error = (...args: unknown[]) => {
    originalError(...args);
    forward("error", formatArgs(args));
  };
  console.warn = (...args: unknown[]) => {
    originalWarn(...args);
    forward("warn", formatArgs(args));
  };

  window.addEventListener("error", (e) => {
    const detail = e.error instanceof Error ? formatArg(e.error) : e.message;
    forward("error", `Uncaught: ${detail}`);
  });

  window.addEventListener("unhandledrejection", (e) => {
    forward("error", `Unhandled promise rejection: ${formatArg(e.reason)}`);
  });
}
