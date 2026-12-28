// SPDX-License-Identifier: AGPL-3.0-only
// Uploading a picture of the club's look (ADR 0092): its logo or what is
// behind its header, and what has become of the latest upload. A plain form:
// it works without JavaScript.
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "./action-form.tsx";
import { RefreshWhile } from "./refresh-while.tsx";

export async function PictureUpload({
  action,
  csrf,
  status,
  testId,
  confirm,
}: {
  action: string;
  csrf: string;
  status: "uploading" | "processing" | "failed" | null;
  testId: string;
  /** What whoever uploads has to say about the picture first. */
  confirm?: string;
}) {
  const t = await getTranslations("clubLook.logo");
  return (
    <>
      {status === "uploading" || status === "processing" ? (
        <p role="status" className="text-sm">
          {t("processing")}
          {status === "processing" ? <RefreshWhile /> : null}
        </p>
      ) : null}
      {status === "failed" ? <p className="text-sm text-danger">{t("failed")}</p> : null}
      <form
        method="post"
        action={action}
        encType="multipart/form-data"
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="csrf" value={csrf} />
        <label className="block text-sm">
          {t("choose", { mb: PICTURE_MAX_BYTES / (1024 * 1024) })}
          <input
            type="file"
            name="file"
            required
            accept={PICTURE_CONTENT_TYPES.join(",")}
            className="mt-1 block max-w-full text-sm"
            data-testid={`${testId}-file`}
          />
        </label>
        {confirm ? (
          <label className="flex min-h-11 basis-full items-center gap-2 text-sm">
            <input type="checkbox" name="nobody" required data-testid={`${testId}-nobody`} />
            {confirm}
          </label>
        ) : null}
        <button type="submit" className={secondaryButtonClass} data-testid={`${testId}-upload`}>
          {t("upload")}
        </button>
      </form>
    </>
  );
}
