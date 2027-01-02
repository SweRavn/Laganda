// SPDX-License-Identifier: AGPL-3.0-only
// A governing document's or a meeting item's text as it is read (P3.28 part
// C, ADR 0088): with its settings markers, and its pictures, whose links were
// made for whoever reads it.
import type { TextPicture as Picture } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { Markdown } from "./markdown.tsx";
import { TextPicture } from "./text-picture.tsx";

export async function DocumentText({
  source,
  pictures,
  settings = false,
  testId,
}: {
  source: string;
  pictures: readonly Picture[];
  /** Show settings markers (governing documents). */
  settings?: boolean;
  testId?: string;
}) {
  const t = await getTranslations();
  return (
    <Markdown
      source={source}
      settings={settings}
      {...(testId ? { testId } : {})}
      picture={(id, alt) => {
        const picture = pictures.find((p) => p.id === id);
        return picture ? (
          <div data-testid="text-picture">
            <TextPicture picture={picture} alt={alt} t={t} />
          </div>
        ) : null;
      }}
    />
  );
}

/** What the editor shows of the pictures that are in the texts already. */
export const knownInTexts = (
  pictures: readonly Picture[],
  described: ReadonlyMap<string, string>,
) =>
  pictures.map((p) => ({
    id: p.id,
    alt: described.get(p.id) ?? "",
    src: p.images?.small ?? null,
  }));
