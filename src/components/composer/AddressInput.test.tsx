import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { AddressInput } from "./AddressInput";

// Mock the contacts search
const mockSearchContacts = vi.fn().mockResolvedValue([]);
vi.mock("@/services/db/contacts", () => ({
  searchContacts: (...args: unknown[]) => mockSearchContacts(...args),
}));

describe("AddressInput debounce behavior", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockSearchContacts.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should not search immediately on input change", () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AddressInput label="To" addresses={[]} onChange={onChange} />,
    );

    const input = getByRole("textbox", { name: "To" });
    fireEvent.change(input, { target: { value: "jo" } });

    // Should NOT have searched yet (debounce not elapsed)
    expect(mockSearchContacts).not.toHaveBeenCalled();
  });

  it("should search after debounce period", async () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AddressInput label="To" addresses={[]} onChange={onChange} />,
    );

    const input = getByRole("textbox", { name: "To" });
    fireEvent.change(input, { target: { value: "jo" } });

    // Advance past 200ms debounce
    await vi.advanceTimersByTimeAsync(250);
    expect(mockSearchContacts).toHaveBeenCalledWith("jo", 5);
  });

  it("should not search when input is too short", async () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AddressInput label="To" addresses={[]} onChange={onChange} />,
    );

    const input = getByRole("textbox", { name: "To" });
    fireEvent.change(input, { target: { value: "j" } });

    await vi.advanceTimersByTimeAsync(250);
    expect(mockSearchContacts).not.toHaveBeenCalled();
  });

  it("should debounce rapid keystrokes", async () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AddressInput label="To" addresses={[]} onChange={onChange} />,
    );

    const input = getByRole("textbox", { name: "To" });

    // Simulate rapid typing — each keystroke resets the debounce
    fireEvent.change(input, { target: { value: "jo" } });
    await vi.advanceTimersByTimeAsync(100);
    fireEvent.change(input, { target: { value: "joh" } });
    await vi.advanceTimersByTimeAsync(100);
    fireEvent.change(input, { target: { value: "john" } });

    // At this point 200ms haven't passed since the last change
    expect(mockSearchContacts).not.toHaveBeenCalled();

    // Now advance past debounce from last keystroke
    await vi.advanceTimersByTimeAsync(250);
    expect(mockSearchContacts).toHaveBeenCalledTimes(1);
    expect(mockSearchContacts).toHaveBeenCalledWith("john", 5);
  });
});

describe("AddressInput keyboard navigation", () => {
  beforeEach(() => {
    // Fake timers keep the contact-search debounce from firing after the test
    vi.useFakeTimers();
    mockSearchContacts.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Render and return the address input element. */
  function setup(addresses: string[] = [], onChange = vi.fn()) {
    render(<AddressInput label="To" addresses={addresses} onChange={onChange} />);
    return { input: screen.getByLabelText("To"), onChange };
  }

  it("lets Tab move focus on when the field is empty", () => {
    const { input } = setup();

    // fireEvent reports whether preventDefault was called: true means "not prevented"
    const notPrevented = fireEvent.keyDown(input, { key: "Tab" });
    expect(notPrevented).toBe(true);
  });

  it("lets Tab move focus on when addresses are already committed", () => {
    const { input } = setup(["someone@example.com"]);

    const notPrevented = fireEvent.keyDown(input, { key: "Tab" });
    expect(notPrevented).toBe(true);
  });

  it("commits a typed address on Tab and keeps focus in the field", () => {
    const { input, onChange } = setup();

    fireEvent.change(input, { target: { value: "someone@example.com" } });
    const notPrevented = fireEvent.keyDown(input, { key: "Tab" });

    expect(onChange).toHaveBeenCalledWith(["someone@example.com"]);
    // Prevented, because this Tab was consumed to commit the address
    expect(notPrevented).toBe(false);
  });

  it("commits a typed address on Enter", () => {
    const { input, onChange } = setup();

    fireEvent.change(input, { target: { value: "someone@example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith(["someone@example.com"]);
  });

  it("swallows Enter on an empty field instead of submitting anything", () => {
    const { input, onChange } = setup();

    const notPrevented = fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).not.toHaveBeenCalled();
    expect(notPrevented).toBe(false);
  });

  it("removes the last address on Backspace in an empty field", () => {
    const { input, onChange } = setup(["a@example.com", "b@example.com"]);

    fireEvent.keyDown(input, { key: "Backspace" });

    expect(onChange).toHaveBeenCalledWith(["a@example.com"]);
  });
});
