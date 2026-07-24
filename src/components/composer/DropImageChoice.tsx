import { ImagePlus, Paperclip } from "lucide-react";

interface DropImageChoiceProps {
  /** Images the user just dropped. */
  files: File[];
  onEmbed: () => void;
  onAttach: () => void;
  onCancel: () => void;
}

/**
 * Asked once per drop when the dropped files can be shown inside the message.
 * Everything that cannot be displayed inline is attached without asking, so
 * this only appears for images.
 */
export function DropImageChoice({
  files,
  onEmbed,
  onAttach,
  onCancel,
}: DropImageChoiceProps) {
  if (files.length === 0) return null;

  const label =
    files.length === 1
      ? files[0]!.name
      : `${files.length} images`;

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center glass-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Insert dropped images"
      onClick={onCancel}
    >
      <div
        className="glass-modal bg-bg-primary border border-border-primary rounded-lg p-4 w-80 max-w-[90%]"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm text-text-primary mb-1">Insert {label}</p>
        <p className="text-xs text-text-tertiary mb-4">
          Show the image in the message, or send it as a file attachment.
        </p>

        <div className="flex flex-col gap-2">
          <button
            onClick={onEmbed}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-md bg-accent text-white text-sm hover:bg-accent-hover"
          >
            <ImagePlus size={16} />
            Insert in message
          </button>
          <button
            onClick={onAttach}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-md bg-bg-tertiary text-text-primary text-sm hover:bg-bg-hover"
          >
            <Paperclip size={16} />
            Attach as file
          </button>
          <button
            onClick={onCancel}
            className="w-full px-3 py-2 rounded-md text-text-secondary text-sm hover:bg-bg-hover"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
