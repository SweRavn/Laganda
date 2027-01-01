// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of an exercise and of an announcement as they are read (P3.28,
// ADR 0088). The links are made for whoever reads the text.
import type { TextPicture as Picture } from "@laganda/shared";
import type { getTranslations } from "next-intl/server";

/** One of them: opens in full size; while it is being checked, or when it could not be used, a line. */
export function TextPicture({
  picture: p,
  alt,
  t,
}: {
  picture: Omit<Picture, "id">;
  alt: string | null;
  t: Awaited<ReturnType<typeof getTranslations<never>>>;
}) {
  if (!p.images)
    return (
      <p className="text-sm text-muted">
        {t(p.status === "failed" ? "training.pictureFailed" : "training.pictureProcessing")}
      </p>
    );
  return (
    <a
      href={p.images.large}
      target="_blank"
      rel="noopener noreferrer"
      title={t("training.openPicture")}
      className="inline-block"
    >
      <img
        src={p.images.large}
        srcSet={`${p.images.small} 480w, ${p.images.large} 1600w`}
        sizes="(min-width: 640px) 28rem, 100vw"
        width={p.width ?? undefined}
        height={p.height ?? undefined}
        alt={alt || t("training.altMissing")}
        loading="lazy"
        className="h-auto max-h-96 w-auto max-w-full rounded-lg border border-border bg-raised"
      />
    </a>
  );
}
