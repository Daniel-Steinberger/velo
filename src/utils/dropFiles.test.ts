import { describe, it, expect } from "vitest";
import { isEmbeddableImage, partitionDroppedFiles, toDataUrl } from "./dropFiles";

describe("isEmbeddableImage", () => {
  it("accepts image formats browsers can render", () => {
    expect(isEmbeddableImage("image/png", "a.png")).toBe(true);
    expect(isEmbeddableImage("image/jpeg", "a.jpg")).toBe(true);
    expect(isEmbeddableImage("image/gif", "a.gif")).toBe(true);
    expect(isEmbeddableImage("image/webp", "a.webp")).toBe(true);
    expect(isEmbeddableImage("image/svg+xml", "a.svg")).toBe(true);
  });

  it("rejects image formats browsers cannot render, since embedding would break", () => {
    expect(isEmbeddableImage("image/tiff", "scan.tiff")).toBe(false);
    expect(isEmbeddableImage("image/heic", "photo.heic")).toBe(false);
  });

  it("rejects everything that is not an image", () => {
    expect(isEmbeddableImage("application/pdf", "report.pdf")).toBe(false);
    expect(isEmbeddableImage("text/plain", "notes.txt")).toBe(false);
    expect(isEmbeddableImage("application/zip", "bundle.zip")).toBe(false);
  });

  it("falls back to the extension when the platform reports no MIME type", () => {
    expect(isEmbeddableImage("", "diagram.svg")).toBe(true);
    expect(isEmbeddableImage("", "photo.JPEG")).toBe(true);
    expect(isEmbeddableImage("", "archive.tar.gz")).toBe(false);
    expect(isEmbeddableImage("", "noextension")).toBe(false);
  });

  it("is not fooled by an image extension inside the name", () => {
    expect(isEmbeddableImage("", "png.pdf")).toBe(false);
  });
});

describe("partitionDroppedFiles", () => {
  const file = (name: string, type: string) => ({ name, type });

  it("separates images from files that can only be attached", () => {
    const { embeddable, attachOnly } = partitionDroppedFiles([
      file("logo.png", "image/png"),
      file("report.pdf", "application/pdf"),
      file("chart.svg", "image/svg+xml"),
      file("data.csv", "text/csv"),
    ]);

    expect(embeddable.map((f) => f.name)).toEqual(["logo.png", "chart.svg"]);
    expect(attachOnly.map((f) => f.name)).toEqual(["report.pdf", "data.csv"]);
  });

  it("returns empty lists for an empty drop", () => {
    expect(partitionDroppedFiles([])).toEqual({ embeddable: [], attachOnly: [] });
  });

  it("puts everything under attachOnly when nothing is embeddable", () => {
    const { embeddable, attachOnly } = partitionDroppedFiles([
      file("a.pdf", "application/pdf"),
      file("b.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ]);

    expect(embeddable).toEqual([]);
    expect(attachOnly).toHaveLength(2);
  });
});

describe("toDataUrl", () => {
  it("builds a data URL from mime type and base64", () => {
    expect(toDataUrl("image/png", "AAAA")).toBe("data:image/png;base64,AAAA");
  });

  it("falls back to a generic type when none is given", () => {
    expect(toDataUrl("", "AAAA")).toBe("data:application/octet-stream;base64,AAAA");
  });
});
