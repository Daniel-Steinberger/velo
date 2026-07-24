import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

import { invoke } from "@tauri-apps/api/core";
import { syncQuitOnClose, quitApp } from "./windowBehavior";

describe("windowBehavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncQuitOnClose passes the flag to the backend", async () => {
    await syncQuitOnClose(true);
    expect(invoke).toHaveBeenCalledWith("set_quit_on_close", { enabled: true });

    await syncQuitOnClose(false);
    expect(invoke).toHaveBeenCalledWith("set_quit_on_close", { enabled: false });
  });

  it("quitApp invokes the quit command", async () => {
    await quitApp();
    expect(invoke).toHaveBeenCalledWith("quit_app");
  });

  it("does not throw when the backend command fails", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("no backend"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(syncQuitOnClose(true)).resolves.toBeUndefined();
    await expect(quitApp()).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(2);

    spy.mockRestore();
  });
});
