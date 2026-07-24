import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DropImageChoice } from "./DropImageChoice";

function imageFile(name: string) {
  return new File(["x"], name, { type: "image/png" });
}

describe("DropImageChoice", () => {
  it("renders nothing when no files are pending", () => {
    const { container } = render(
      <DropImageChoice files={[]} onEmbed={vi.fn()} onAttach={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("names the single dropped file", () => {
    render(
      <DropImageChoice
        files={[imageFile("logo.png")]}
        onEmbed={vi.fn()}
        onAttach={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Insert logo.png")).toBeInTheDocument();
  });

  it("summarises multiple dropped files", () => {
    render(
      <DropImageChoice
        files={[imageFile("a.png"), imageFile("b.png"), imageFile("c.png")]}
        onEmbed={vi.fn()}
        onAttach={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Insert 3 images")).toBeInTheDocument();
  });

  it("offers embedding and attaching", () => {
    const onEmbed = vi.fn();
    const onAttach = vi.fn();
    render(
      <DropImageChoice
        files={[imageFile("logo.png")]}
        onEmbed={onEmbed}
        onAttach={onAttach}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText("Insert in message"));
    expect(onEmbed).toHaveBeenCalled();

    fireEvent.click(screen.getByText("Attach as file"));
    expect(onAttach).toHaveBeenCalled();
  });

  it("cancels on the button and on a click outside the dialog", () => {
    const onCancel = vi.fn();
    render(
      <DropImageChoice
        files={[imageFile("logo.png")]}
        onEmbed={vi.fn()}
        onAttach={vi.fn()}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("dialog"));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("does not cancel when clicking inside the dialog body", () => {
    const onCancel = vi.fn();
    render(
      <DropImageChoice
        files={[imageFile("logo.png")]}
        onEmbed={vi.fn()}
        onAttach={vi.fn()}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByText("Insert logo.png"));
    expect(onCancel).not.toHaveBeenCalled();
  });
});
