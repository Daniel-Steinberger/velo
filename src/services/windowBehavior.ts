import { invoke } from "@tauri-apps/api/core";

/**
 * Tell the Rust backend whether closing the main window should quit the app
 * instead of hiding it in the tray. The setting itself lives in the SQLite
 * settings table, which only the frontend can read, so the backend has to be
 * told about it on startup and whenever the user changes it.
 */
export async function syncQuitOnClose(enabled: boolean): Promise<void> {
  try {
    await invoke("set_quit_on_close", { enabled });
  } catch (err) {
    console.error("Failed to sync quit-on-close preference:", err);
  }
}

/**
 * Quit the whole app, not just the current window. The tray menu offers this
 * too, but on desktops without a StatusNotifierItem host (for example GNOME
 * without the AppIndicator extension) the tray icon never appears, which would
 * otherwise leave no way to quit from the UI at all.
 */
export async function quitApp(): Promise<void> {
  try {
    await invoke("quit_app");
  } catch (err) {
    console.error("Failed to quit the app:", err);
  }
}
