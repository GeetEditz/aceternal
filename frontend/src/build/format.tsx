import { Fragment } from "react";

/** Role label for the UI: Ace is the team lead. */
export function roleLabel(role: string): string {
  return role === "ace" ? "Lead" : role.charAt(0).toUpperCase() + role.slice(1);
}

/** Minimal inline formatting for agent replies: `code` spans in the mono font. */
export function InlineText({ text }: { text: string }) {
  const parts = text.split(/(`[^`\n]+`)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
          <code key={i} className="rounded-sm bg-surface-subtle px-1 py-px font-mono text-[0.9em]">
            {part.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
