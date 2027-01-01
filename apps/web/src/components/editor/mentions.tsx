// SPDX-License-Identifier: AGPL-3.0-only
// The team's names after "@" (P3.11 part B), in the plain field and in the
// editor: what is stored is the same text, whichever it was written in.
import { secondaryButtonClass } from "@laganda/ui/look";

export interface Mentions {
  /** What can be written after "@": the form sends whose names they are. */
  names: readonly string[];
  /** What the list of suggestions is called for screen readers. */
  label: string;
}
/** The text before the cursor ends with "@" and the beginning of a name: how much of it, and whose. */
export function namesAt(
  before: string,
  names: readonly string[],
): { typed: number; names: string[] } | null {
  const match = /(?:^|[\s(])@([^\s@]{0,30})$/u.exec(before);
  if (!match) return null;
  const typed = match[1]!.toLocaleLowerCase();
  const fits = names.filter((name) =>
    name
      .toLocaleLowerCase()
      .split(" ")
      .some((part) => part.startsWith(typed)),
  );
  return fits.length > 0 ? { typed: match[1]!.length, names: fits.slice(0, 6) } : null;
}

export function MentionNames({
  names,
  label,
  onChoose,
}: {
  names: readonly string[];
  label: string;
  onChoose: (name: string) => void;
}) {
  return (
    <ul aria-label={label} className="mt-1 flex flex-wrap gap-2">
      {names.map((name) => (
        <li key={name}>
          <button
            type="button"
            // The text keeps its focus, and its cursor where the name goes.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(name)}
            className={secondaryButtonClass}
            data-testid="mention-suggestion"
          >
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}
