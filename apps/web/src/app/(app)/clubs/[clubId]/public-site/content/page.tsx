// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats", its content (P3.11, ADR 0077): the text about the club, and
// the parts of the home page in their order.
import { PUBLIC_ABOUT_MAX, PUBLIC_ABOUT_PICTURES_MAX } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { DragRows } from "../../../../../../components/drag-rows.tsx";
import { EditorTexts } from "../../../../../../components/editor/editor-texts.tsx";
import { TextEditor } from "../../../../../../components/editor/text-editor.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { sectionClass, siteManager } from "../../../../../../components/public-site-settings.tsx";
import { TapChoice } from "../../../../../../components/tap-choice.tsx";
import { getPublicSiteSettings } from "../../../../../../server/data.ts";
import { publicPath } from "../../../../../../server/public-path.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.content.title") };
}

export default async function PublicSiteContentPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t] = await Promise.all([getTranslations("publicSiteAdmin"), siteManager(clubId)]);
  const settings = await getPublicSiteSettings(clubId);
  const address = publicPath(settings.slug);
  const club = <input type="hidden" name="clubId" value={clubId} />;

  return (
    <>
      {/* Across both columns; below it the settings, and beside them the page as it will be (layout.tsx). */}
      <div className="col-span-full min-w-0 space-y-2">
        <PageHeading helpTopic="public-site.club">{t("title")}</PageHeading>
        <FormError code={query.error} />
      </div>
      <div className="min-w-0 space-y-6">
        <section aria-labelledby="site-content" className={sectionClass}>
          <h2 id="site-content" className="text-lg font-semibold">
            {t("content.title")}
          </h2>
          <ActionForm action="public-site-about" className="space-y-2">
            {club}
            <EditorTexts
              pictures={{
                // Only those of its posts, which say who can be recognised (ADR 0077).
                upload: null,
                max: PUBLIC_ABOUT_PICTURES_MAX,
                rule: t("content.aboutPictures"),
                // The page's own address when it is on: a signed link is half a kilobyte.
                known: settings.aboutPictures.map((p) => ({
                  id: p.id,
                  alt: p.alt,
                  src: settings.turnedOnAt ? `${address}/media/${p.id}/480` : p.url,
                })),
              }}
            >
              <TextEditor
                name="about"
                label={t("content.about")}
                rows={5}
                maxLength={PUBLIC_ABOUT_MAX}
                defaultValue={settings.about ?? ""}
                headings
                pictures
                load="focus"
                testId="site-about"
                className={inputClass}
              />
            </EditorTexts>
            <button type="submit" className={buttonClass} data-testid="site-about-save">
              {t("content.saveAbout")}
            </button>
          </ActionForm>
          <p className="text-sm text-muted">{t("content.order")}</p>
          <ActionForm action="public-site-blocks" testId="site-blocks">
            {club}
            <DragRows>
              {settings.blocks.map((b, i) => (
                <li
                  key={b.key}
                  // Sponsors stay last (P3.12).
                  draggable={b.key !== "sponsors"}
                  className="flex flex-wrap items-center gap-2 bg-raised px-3 py-2"
                  data-testid={`block-row-${b.key}`}
                >
                  <input type="hidden" name="block" value={`${b.key}:${b.shown}`} />
                  <span className="min-w-0 flex-1">{t(`blocks.${b.key}`)}</span>
                  <button
                    type="submit"
                    name="up"
                    value={i}
                    disabled={i === 0 || b.key === "sponsors"}
                    aria-label={t("content.up", { block: t(`blocks.${b.key}`) })}
                    className={`${secondaryButtonClass} disabled:opacity-40`}
                  >
                    ↑
                  </button>
                  <button
                    type="submit"
                    name="down"
                    value={i}
                    disabled={
                      b.key === "sponsors" ||
                      (settings.blocks[i + 1]?.key ?? "sponsors") === "sponsors"
                    }
                    aria-label={t("content.down", { block: t(`blocks.${b.key}`) })}
                    className={`${secondaryButtonClass} disabled:opacity-40`}
                  >
                    ↓
                  </button>
                  <TapChoice
                    name="toggle"
                    value={String(i)}
                    chosen={b.shown}
                    testId={`block-toggle-${b.key}`}
                  >
                    {b.shown ? t("shown") : t("hidden")}
                  </TapChoice>
                </li>
              ))}
            </DragRows>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
