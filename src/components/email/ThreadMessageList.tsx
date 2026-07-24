import { useMemo } from "react";
import type { DbMessage } from "@/services/db/messages";
import {
  buildReplyTree,
  dbMessageToThreadable,
  type ReplyTreeNode,
} from "@/services/threading/threadBuilder";
import { ThreadMessageRow } from "./ThreadMessageRow";

interface ThreadMessageListProps {
  messages: DbMessage[];
  /** "stacked" = flat history (newest first); "tree" = indented reply tree. */
  mode: "stacked" | "tree";
  /** Called when a message row is clicked (opens the parent thread). */
  onOpen: () => void;
}

/**
 * Renders the messages of an expanded thread inline in the mail list, either
 * as a flat newest-first history (stacked) or as an indented reply tree (tree).
 */
export function ThreadMessageList({ messages, mode, onOpen }: ThreadMessageListProps) {
  const byId = useMemo(() => {
    const m = new Map<string, DbMessage>();
    for (const msg of messages) m.set(msg.id, msg);
    return m;
  }, [messages]);

  if (mode === "stacked") {
    // Flat, newest first (mirrors the parent card, which shows the latest message).
    const ordered = [...messages].sort((a, b) => b.date - a.date);
    return (
      <div className="bg-bg-secondary/40">
        {ordered.map((msg) => (
          <ThreadMessageRow
            key={msg.id}
            message={msg}
            depth={0}
            showReplyArrow={false}
            onOpen={onOpen}
          />
        ))}
      </div>
    );
  }

  // Tree mode: reconstruct reply relationships from the RFC headers. When those
  // headers are absent (e.g. Gmail API accounts), every message becomes its own
  // root and this degrades to a flat oldest-first list.
  const roots = buildReplyTree(messages.map(dbMessageToThreadable));

  const renderNode = (node: ReplyTreeNode, depth: number): React.ReactNode => {
    const msg = byId.get(node.message.id);
    if (!msg) return null;
    return (
      <div key={node.message.id}>
        <ThreadMessageRow
          message={msg}
          depth={depth}
          showReplyArrow={depth > 0}
          onOpen={onOpen}
        />
        {node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return <div className="bg-bg-secondary/40">{roots.map((r) => renderNode(r, 0))}</div>;
}
