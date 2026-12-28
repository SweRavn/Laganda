// SPDX-License-Identifier: AGPL-3.0-only
// A message from whoever runs the installation (P3.26 part C, ADR 0084),
// opened from its notice. Opening it marks it read; a security message asks a
// club manager to confirm.
import { Stack } from "expo-router";
import { useEffect } from "react";
import { Linking } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useAnswerPlatformMessage, usePlatformMessage } from "../../../api/platform-messages.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { Markdown } from "../../../components/markdown.tsx";
import { useFamilyClubs } from "../../../components/my-clubs.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function PlatformMessageScreen() {
  const messageId = useIdParam("messageId");
  if (!messageId) return <NotFound />;
  return <PlatformMessage messageId={messageId} />;
}

function PlatformMessage({ messageId }: { messageId: string }) {
  const t = useTranslations("platformMessage");
  const common = useTranslations("common");
  const format = useFormatter();
  const message = usePlatformMessage(messageId, useLocale());
  const { mutate: markRead } = useAnswerPlatformMessage(messageId);
  const confirm = useAnswerPlatformMessage(messageId);
  const online = useOnline();
  const clubs = useFamilyClubs();
  const m = message.data;
  const opened = m !== undefined;
  useEffect(() => {
    if (opened) markRead("read");
  }, [opened, markRead]);
  if (!m) {
    if (message.isError)
      return (
        <Screen>
          <ErrorView error={message.error} onRetry={() => void message.refetch()} />
        </Screen>
      );
    return <Loading label={common("loading")} />;
  }
  const time = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  return (
    <Screen
      refreshing={message.isRefetching}
      onRefresh={() => void message.refetch()}
      testID="platform-message"
    >
      <Stack.Screen options={{ title: t("title") }} />
      <DataAge updatedAt={message.dataUpdatedAt} />
      <Heading>{m.title}</Heading>
      <Muted>{[t("from"), time(m.sentAt)].join(" · ")}</Muted>
      <Markdown source={m.body} testID="platform-message-body" />
      {/* A personal data breach to assess (P3.31 part D): on the web, with a second factor. */}
      {(m.breachClubs ?? []).length > 0 ? (
        <Section title={t("breachTitle")}>
          <Muted>{t("breachText")}</Muted>
          {(m.breachClubs ?? []).map((clubId) => (
            <LinkButton
              key={clubId}
              label={[t("breachOpen"), clubs.size > 1 ? clubs.get(clubId) : null]
                .filter(Boolean)
                .join(": ")}
              onPress={() =>
                void Linking.openURL(webUrl(`/clubs/${clubId}/data-protection/breaches`))
              }
              testID="platform-message-breach"
            />
          ))}
        </Section>
      ) : null}
      {m.needsConfirmation ? (
        <Section title={t("confirmTitle")}>
          {m.confirmedAt ? (
            <Muted testID="platform-message-confirmed">
              {t("confirmed", { when: time(m.confirmedAt) })}
            </Muted>
          ) : (
            <>
              <Muted>{t("confirmHelp")}</Muted>
              <Button
                label={t("confirm")}
                disabled={!online}
                busy={confirm.isPending}
                onPress={() => confirm.mutate("confirm")}
                testID="platform-message-confirm"
              />
              <FormError errors={formErrorsOf(confirm.error)} />
            </>
          )}
        </Section>
      ) : null}
    </Screen>
  );
}
