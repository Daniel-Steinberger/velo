/**
 * Helpers for files dropped onto the composer.
 *
 * Dropping a file should attach it, not insert a link to a local path: the
 * recipient almost never has access to the sender's file system. Files that can
 * be shown inside the message (images) are the one case where both make sense,
 * so those get a choice and everything else is attached straight away.
 */

/** MIME types we can embed in the message body. */
const EMBEDDABLE_PREFIX = "image/";

/**
 * Image formats that browsers cannot render inline, so embedding them would
 * leave the recipient with a broken image.
 */
const NON_RENDERABLE_IMAGE_TYPES = new Set([
  "image/tiff",
  "image/vnd.adobe.photoshop",
  "image/heic",
  "image/heif",
]);

/** Extension fallback for the case where the browser reports no MIME type. */
const EMBEDDABLE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "avif",
  "bmp",
  "ico",
]);

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

/**
 * Can this file be displayed inside the message body?
 */
export function isEmbeddableImage(mimeType: string, filename = ""): boolean {
  const mime = mimeType.toLowerCase();

  if (mime.startsWith(EMBEDDABLE_PREFIX)) {
    return !NON_RENDERABLE_IMAGE_TYPES.has(mime);
  }

  // Some platforms hand over an empty type for dragged files
  if (mime === "") {
    return EMBEDDABLE_EXTENSIONS.has(extensionOf(filename));
  }

  return false;
}

export interface DroppedFileSplit<T> {
  /** Files the user can choose to embed or attach. */
  embeddable: T[];
  /** Files that can only be attached. */
  attachOnly: T[];
}

/**
 * Split dropped files into the ones worth asking about and the rest.
 * Generic over the file type so it can be tested without a real File object.
 */
export function partitionDroppedFiles<T extends { type: string; name: string }>(
  files: T[],
): DroppedFileSplit<T> {
  const embeddable: T[] = [];
  const attachOnly: T[] = [];

  for (const file of files) {
    if (isEmbeddableImage(file.type, file.name)) {
      embeddable.push(file);
    } else {
      attachOnly.push(file);
    }
  }

  return { embeddable, attachOnly };
}

/** Build the data URL used to embed an image in the message body. */
export function toDataUrl(mimeType: string, base64: string): string {
  const mime = mimeType || "application/octet-stream";
  return `data:${mime};base64,${base64}`;
}
