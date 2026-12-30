// SPDX-License-Identifier: AGPL-3.0-only
// One's own pictures and films that others have by a programme one gave (P3.38
// part B): deleted here for everybody, also by somebody who no longer leads.
// Never who has them.
import { isUuid } from "@laganda/shared";
import { BackLink, foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { mediaTexts, programmeLabels } from "../../../../../components/programme-labels.ts";
import { ProgrammeMedia } from "../../../../../components/programme-media.tsx";
import { getGivenMedia } from "../../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.media.title") };
}

export default async function GivenMediaPage({ searchParams }: Props) {
  const [query, { t }] = await Promise.all([searchParams, programmeLabels()]);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const { items, nextCursor } = await getGivenMedia(cursor);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href="/me/training">{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.given-media">
          {t("givenProgrammes.media.title")}
        </PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("givenProgrammes.media.intro")}</p>
      </div>
      {query.removed ? <Notice>{t("givenProgrammes.media.removed")}</Notice> : null}
      <FormError code={query.error} />
      {items.length === 0 ? (
        <p className="text-muted" data-testid="given-media-none">
          {t("givenProgrammes.media.none")}
        </p>
      ) : (
        <ul className="space-y-6" data-testid="given-media">
          {items.map((m) => {
            const name = t(
              m.kind === "film" ? "givenProgrammes.media.film" : "givenProgrammes.media.picture",
            );
            return (
              <li key={m.id} className="space-y-2" data-testid="given-media-item">
                <ProgrammeMedia first={m} alt="" name={name} texts={mediaTexts(t)} />
                <details>
                  <summary className={foldClass} data-testid="given-media-remove-open">
                    {t("givenProgrammes.media.remove")}
                  </summary>
                  <ActionForm action="given-media-remove" className="mt-3 space-y-3">
                    <input type="hidden" name="mediaId" value={m.id} />
                    <p className="max-w-prose text-sm">{t("givenProgrammes.media.removeText")}</p>
                    <button type="submit" className={buttonClass} data-testid="given-media-remove">
                      {t("givenProgrammes.media.remove")}
                    </button>
                  </ActionForm>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {nextCursor ? (
        <LinkButton href={`/me/training/given-media?cursor=${nextCursor}`}>
          {t("givenProgrammes.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
