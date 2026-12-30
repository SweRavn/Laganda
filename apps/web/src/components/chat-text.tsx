// SPDX-License-Identifier: AGPL-3.0-only
// A chat message's text (P3.44): the names in it lead to the people whose
// page the reader can open, and the
// reader's own name is marked (bold in a frame, not by colour alone).
import { type ShownMention, textParts } from "@laganda/shared/mention-parts";
import { TextLink } from "@laganda/ui/links";

export function ChatText({
  text,
  mentions,
  meId,
  clubId,
  opens,
  you,
}: {
  text: string;
  mentions: ShownMention[] | undefined;
  meId: string;
  clubId: string;
  /** Whose page a name leads to. */
  opens: readonly string[];
  /** "(you)", for screen readers. */
  you: string;
}) {
  return textParts(text, mentions).map(({ text: part, mention }, i) => {
    if (!mention?.personId) return part;
    if (mention.personId === meId) {
      return (
        <strong key={i} className="rounded border border-current px-0.5" data-testid="chat-me">
          {part}
          <span className="sr-only"> {you}</span>
        </strong>
      );
    }
    return !opens.includes(mention.personId) ? (
      <span key={i} className="font-semibold" data-testid="chat-name">
        {part}
      </span>
    ) : (
      <TextLink
        key={i}
        href={`/people/${mention.personId}?clubId=${clubId}`}
        data-testid="chat-name"
      >
        {part}
      </TextLink>
    );
  });
}
