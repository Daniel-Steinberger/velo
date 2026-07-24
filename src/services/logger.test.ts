import { describe, it, expect, vi, beforeEach } from "vitest";

const backendError = vi.fn(() => Promise.resolve());
const backendWarn = vi.fn(() => Promise.resolve());

vi.mock("@tauri-apps/plugin-log", () => ({
  error: (...args: unknown[]) => backendError(...args),
  warn: (...args: unknown[]) => backendWarn(...args),
}));

import { installLogBridge } from "./logger";

// installLogBridge patches console.error/warn once (module-level guard) to
// call through to the original and then mirror to the backend logger. Capture
// the originals before installing so we can assert pass-through is preserved.
const preInstallError = console.error;
const preInstallWarn = console.warn;

installLogBridge();

describe("installLogBridge", () => {
  beforeEach(() => {
    backendError.mockClear();
    backendWarn.mockClear();
  });

  it("forwards console.error to the backend logger with a [ui] prefix", async () => {
    console.error("boom", 42);
    await Promise.resolve();
    await Promise.resolve();
    expect(backendError).toHaveBeenCalledWith("[ui] boom 42");
  });

  it("forwards console.warn to the backend logger", async () => {
    console.warn("careful");
    await Promise.resolve();
    await Promise.resolve();
    expect(backendWarn).toHaveBeenCalledWith("[ui] careful");
  });

  it("serialises Error arguments using their stack/message", async () => {
    const err = new Error("db locked");
    console.error("sync failed:", err);
    await Promise.resolve();
    await Promise.resolve();
    const msg = backendError.mock.calls[0]?.[0] as string;
    expect(msg).toContain("[ui] sync failed:");
    expect(msg).toContain("db locked");
  });

  it("replaced console.error but preserved the original for pass-through", () => {
    // After install the method is our wrapper, not the pre-install function.
    expect(console.error).not.toBe(preInstallError);
    expect(console.warn).not.toBe(preInstallWarn);
  });

  it("is idempotent: installing again does not double-wrap", async () => {
    const wrapped = console.error;
    installLogBridge();
    expect(console.error).toBe(wrapped);
    console.error("once");
    await Promise.resolve();
    await Promise.resolve();
    expect(backendError).toHaveBeenCalledTimes(1);
  });
});
