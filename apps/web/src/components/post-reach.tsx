// SPDX-License-Identifier: AGPL-3.0-only
// Who reads a post (P3.29, ADR 0094): the choice above "Publicera", and the
// same words where a post is read. Plain radio buttons: one choice each, no
// list of groups to get wrong.
import { type Post, POST_REACHES, type PostList, type PostReach } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "./action-form.tsx";
import { SeenPost } from "./seen-post.tsx";

interface Names {
  group: string | null;
  section: string | null;
}

const words = (names: Names) => ({ group: names.group ?? "", section: names.section ?? "" });

/** "För hela föreningen". */
export async function readByText(reach: PostReach, names: Names): Promise<string> {
  const t = await getTranslations("posts.readBy");
  // Its section is gone: its own group reads it.
  return t(reach === "section" && !names.section ? "group" : reach, words(names));
}

export async function ReachField({
  choices,
  chosen,
  names,
}: {
  choices: PostList["reaches"];
  chosen: PostReach;
  names: Names;
}) {
  const t = await getTranslations("posts.reach");
  // Narrowest first; the one it has is always there.
  const shown = POST_REACHES.flatMap((reach) => {
    const choice = choices.find((c) => c.reach === reach);
    return choice || reach === chosen ? [{ reach, submit: choice?.submit ?? "publish" }] : [];
  });
  return (
    <fieldset className="space-y-2" data-testid="post-reach">
      <legend className="font-medium">{t("title")}</legend>
      {shown.map(({ reach, submit }) => (
        <label key={reach} className="flex min-h-11 items-start gap-2 py-1">
          <input
            type="radio"
            name="reach"
            value={reach}
            required
            defaultChecked={reach === chosen}
            className="mt-1"
            data-testid={`reach-${reach}`}
          />
          <span className="min-w-0 break-words">
            {t(reach, words(names))}
            <span className="block text-sm text-muted">
              {t(`${reach}Hint`)}
              {submit === "approval" ? ` ${t("first")}` : ""}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Changing who reads a post that is out: an act of its own, which says who it will be. */
export async function ChangeReach({ post }: { post: Post }) {
  const t = await getTranslations("posts.reach");
  const names = { group: post.group?.name ?? null, section: post.section?.name ?? null };
  return (
    <ActionForm action="post-reach" className="mt-3 space-y-3" testId="reach-form">
      <input type="hidden" name="postId" value={post.id} />
      <SeenPost post={post} />
      <p className="max-w-prose text-sm">{t("changeText")}</p>
      {post.reach === "public" ? (
        <p className="max-w-prose text-sm" data-testid="reach-from-site">
          {t("changeFromSite")}
        </p>
      ) : post.can.reaches.includes("public") ? (
        <p className="max-w-prose text-sm" data-testid="reach-to-site">
          {t("changeToSite")}
        </p>
      ) : null}
      <ReachField
        choices={post.can.reaches.map((reach) => ({ reach, submit: "publish" }))}
        chosen={post.reach}
        names={names}
      />
      <label className="flex items-start gap-2">
        <input type="checkbox" name="confirm" value="true" required className="mt-1" />
        <span>{t("confirm")}</span>
      </label>
      <button type="submit" className={buttonClass} data-testid="reach-save">
        {t("save")}
      </button>
    </ActionForm>
  );
}
