import { memo } from "react";
import { CornerDownRight } from "lucide-react";
import type { DbMessage } from "@/services/db/messages";
import { formatRelativeDate } from "@/utils/date";

interface ThreadMessageRowProps {
  message: DbMessage;
  /** Indentation depth. 0 for a flat (Outlook) list, >0 nests under a parent. */
  depth: number;
  /** Show the reply arrow marker (Thunderbird tree, depth > 0). */
  showReplyArrow: boolean;
  onOpen: () => void;
}

// Base left inset (aligns under the parent card content) plus per-depth step.
const BASE_INDENT_PX = 20;
const DEPTH_STEP_PX = 16;

export const ThreadMessageRow = memo(function ThreadMessageRow({
  message,
  depth,
  showReplyArrow,
  onOpen,
}: ThreadMessageRowProps) {
  const isRead = message.is_read === 1;
  const sender = message.from_name ?? message.from_address ?? "Unknown";

  return (
    <button
      onClick={onOpen}
      aria-label={`${isRead ? "" : "Unread "}message from ${sender}`}
      className="w-full text-left border-b border-border-secondary/60 hover:bg-bg-hover transition-colors py-1.5 pr-4 flex items-center gap-2"
      style={{ paddingLeft: BASE_INDENT_PX + depth * DEPTH_STEP_PX }}
    >
      {showReplyArrow ? (
        <CornerDownRight size={12} className="text-text-tertiary shrink-0" />
      ) : null}
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
          isRead ? "bg-transparent" : "bg-accent"
        }`}
        aria-hidden
      />
      <span
        className={`text-xs truncate flex-1 ${
          isRead ? "text-text-secondary" : "font-semibold text-text-primary"
        }`}
      >
        {sender}
      </span>
      <span className="text-[0.625rem] text-text-tertiary whitespace-nowrap shrink-0">
        {formatRelativeDate(message.date)}
      </span>
    </button>
  );
});
