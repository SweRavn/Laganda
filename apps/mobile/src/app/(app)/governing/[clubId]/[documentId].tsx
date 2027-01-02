// SPDX-License-Identifier: AGPL-3.0-only
// A governing document in the app (P2.4): the text in force (statutes,
// minutes), and for a named signer the draft and who has signed. Signing
// needs a recent login with a second factor and happens on the web; the
// app says so. Cache first.
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import { useKeptPictures } from "../../../../api/kept-pictures.ts";
import { useGoverningDocument } from "../../../../api/queries.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { KeptPicture } from "../../../../components/kept-picture.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { Heading, Loading, Muted, Screen, Section } from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";

export default function GoverningDocumentScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const { clubId, documentId } = useLocalSearchParams<{ clubId: string; documentId: string }>();
  const doc = useGoverningDocument(clubId, documentId);
  const shown = doc.data?.current ?? doc.data?.draft;
  // From before there were any (this phone's own copy, or an older server): none.
  const pictures = shown?.pictures ?? [];
  const kept = useKeptPictures(
    pictures.flatMap((p) => (p.images ? [{ id: p.id, url: p.images.large }] : [])),
  );
  if (!doc.data) {
    if (doc.isError)
      return (
        <Screen>
          <ErrorView error={doc.error} onRetry={() => void doc.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const d = doc.data;
  return (
    <Screen
      refreshing={doc.isRefetching}
      onRefresh={() => void doc.refetch()}
      testID="governing-screen"
    >
      <DataAge updatedAt={doc.dataUpdatedAt} />
      <Heading>{d.name}</Heading>
      <Muted>{`${d.series.name} · ${t(enumKey("governing.statuses", d.status))}`}</Muted>
      {shown ? (
        <Section title={d.current ? t("governing.current") : t("governing.draft")}>
          <Markdown
            source={shown.body}
            settings
            testID="governing-text"
            picture={(id, alt) => {
              const picture = pictures.find((p) => p.id === id);
              return picture ? <KeptPicture picture={{ ...picture, alt }} kept={kept} /> : null;
            }}
          />
        </Section>
      ) : (
        <Muted>{t("governing.noCurrent")}</Muted>
      )}
      {d.draft && d.draft.signers.length > 0 ? (
        <Section title={t("governing.signers")}>
          {d.draft.signers.map((s) => (
            <Muted key={s.signatureId}>
              {[
                s.person ? personLabel(s.person) : "–",
                t(enumKey("governing.signerRoles", s.role)),
                s.signedAt
                  ? t("governing.signedAt", {
                      date: format.dateTime(new Date(s.signedAt), { dateStyle: "medium" }),
                    })
                  : t("governing.waiting"),
              ].join(" · ")}
            </Muted>
          ))}
          {d.draft.signers.some((s) => s.mine) ? <Muted>{t("governing.signOnWeb")}</Muted> : null}
        </Section>
      ) : null}
    </Screen>
  );
}
