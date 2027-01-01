// SPDX-License-Identifier: AGPL-3.0-only
// A post inside the club as its readers see it (P3.29 part B, ADR 0094). The
// API answers "not found" for everybody it is not for; the pictures' links
// are made for this visit and stop working soon after.
import {
  pictureReferences,
  PUBLIC_REPORT_MESSAGE_MAX,
  PUBLIC_REPORT_REASONS,
  type ReadPost,
} from "@laganda/shared";
import { BackLink, LinkButton, openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { postFacts, readableBody } from "../../../../components/blog.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getReadPost } from "../../../../server/data.ts";

type Props = {
  params: Promise<{ postId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("posts.title") };
}

function Picture({
  picture,
  eager,
}: {
  picture: ReadPost["pictures"][number];
  /** The first on the page. */
  eager: boolean;
}) {
  return (
    <img
      src={picture.url}
      alt={picture.alt}
      width={picture.width}
      height={picture.height}
      loading={eager ? "eager" : "lazy"}
      className="h-auto max-w-full rounded-lg"
      data-testid="post-picture"
    />
  );
}

export default async function ReadPostPage({ params, searchParams }: Props) {
  const [{ postId }, query] = await Promise.all([params, searchParams]);
  const [t, post] = await Promise.all([getTranslations(), getReadPost(postId)]);
  const [facts, body] = await Promise.all([postFacts(post), readableBody(post)]);
  const inText = pictureReferences(body).map((p) => p.id);
  const after = post.pictures.filter((p) => !inText.includes(p.id));
  const top = post.pictures.find((p) => p.id === inText[0]) ?? after[0];
  const list = post.group ? `/groups/${post.group.id}/blog` : `/clubs/${post.clubId}/blog`;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <p className="text-sm">
          <BackLink href={list}>
            {[post.group?.name, t("posts.title")].filter(Boolean).join(" · ")}
          </BackLink>
        </p>
        <PageHeading helpTopic="posts.write">{post.title}</PageHeading>
        <p className="text-sm break-words text-muted" data-testid="post-facts">
          {facts}
        </p>
        <FormError code={query.error} />
        {query.reported ? <Notice>{t("posts.report.sent")}</Notice> : null}
      </div>
      <article className="space-y-6" data-testid="post-body">
        <Markdown
          source={body}
          ugc
          picture={(id) => {
            const picture = post.pictures.find((p) => p.id === id);
            return picture ? <Picture picture={picture} eager={picture === top} /> : null;
          }}
        />
        {after.map((picture) => (
          <Picture key={picture.id} picture={picture} eager={picture === top} />
        ))}
      </article>
      {post.can.manage ? (
        <LinkButton href={`/public-posts/${post.id}`} data-testid="post-manage">
          {t("posts.manage")}
        </LinkButton>
      ) : null}
      <details>
        <summary className={openerClass} data-testid="post-report-open">
          {t("posts.report.open")}
        </summary>
        <ActionForm action="post-report" className="mt-3 max-w-prose space-y-4">
          <input type="hidden" name="postId" value={post.id} />
          <p className="text-sm">{t("posts.report.intro")}</p>
          {post.pictures.length > 0 ? (
            <fieldset className="space-y-1">
              <legend className="font-medium">{t("posts.report.about")}</legend>
              {[{ id: "", alt: "" }, ...post.pictures].map((about) => (
                <label key={about.id} className="flex min-h-11 items-start gap-2 py-1">
                  <input
                    type="radio"
                    name="pictureId"
                    value={about.id}
                    defaultChecked={about.id === ""}
                    className="mt-1"
                  />
                  <span className="min-w-0 break-words">
                    {about.id
                      ? t("posts.report.picture", { alt: about.alt })
                      : t("posts.report.text")}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <fieldset className="space-y-1">
            <legend className="font-medium">{t("posts.report.reason")}</legend>
            {PUBLIC_REPORT_REASONS.map((reason) => (
              <label key={reason} className="flex min-h-11 items-start gap-2 py-1">
                <input type="radio" name="reason" value={reason} required className="mt-1" />
                {t(`publicSite.report.reasons.${reason}`)}
              </label>
            ))}
          </fieldset>
          <label className="block space-y-1">
            <span>{t("posts.report.message")}</span>
            <textarea
              name="message"
              rows={3}
              maxLength={PUBLIC_REPORT_MESSAGE_MAX}
              className={inputClass}
            />
          </label>
          <button type="submit" className={buttonClass} data-testid="post-report-send">
            {t("posts.report.send")}
          </button>
        </ActionForm>
      </details>
    </div>
  );
}
