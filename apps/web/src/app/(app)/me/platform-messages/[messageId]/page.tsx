// SPDX-License-Identifier: AGPL-3.0-only
// A message from whoever runs the installation (P3.26 part C, ADR 0084):
// opened from its notice or email by those who got it. Opening it marks it
// read; a security message asks a club manager to confirm.
import { LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { Markdown } from "../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getMyClubs,
  getMyPlatformMessage,
  markPlatformMessageRead,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ messageId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("platformMessage.title") };
}

export default async function PlatformMessagePage({ params, searchParams }: Props) {
  const [{ messageId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations("platformMessage"),
    getLocale(),
    getTimeZone(),
  ]);
  const [message, mine] = await Promise.all([
    getMyPlatformMessage(messageId, locale),
    getMyClubs(),
  ]);
  await markPlatformMessageRead(messageId);
  const clubName = (id: string) => mine.clubs.find((c) => c.club.id === id)?.club.name ?? "";
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
    timeZone,
  });
  const time = (iso: string) => format.format(new Date(iso));
  return (
    <article className="max-w-prose space-y-4" data-testid="platform-message">
      <header>
        <p className="text-sm text-muted">
          {t("from")} · {time(message.sentAt)}
        </p>
        <PageHeading helpTopic="announcements.read">{message.title}</PageHeading>
      </header>
      <FormError code={query.error} />
      <div lang={message.locale}>
        <Markdown source={message.body} testId="platform-message-body" />
      </div>
      {message.breachClubs.length > 0 ? (
        <section
          aria-labelledby="platform-message-breach"
          className="space-y-3 rounded-lg border border-border p-4"
          data-testid="platform-message-breach"
        >
          <h2 id="platform-message-breach" className="font-semibold">
            {t("breachTitle")}
          </h2>
          <p className="text-sm">{t("breachText")}</p>
          <ul className="space-y-2">
            {message.breachClubs.map((clubId) => (
              <li key={clubId}>
                <LinkButton href={`/clubs/${clubId}/data-protection/breaches`}>
                  {t("breachOpen")}
                  {message.breachClubs.length > 1 ? `: ${clubName(clubId)}` : null}
                </LinkButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {message.needsConfirmation ? (
        <section
          aria-labelledby="platform-message-confirm"
          className="space-y-3 rounded-lg border border-border p-4"
          data-testid="platform-message-confirm"
        >
          <h2 id="platform-message-confirm" className="font-semibold">
            {t("confirmTitle")}
          </h2>
          {message.confirmedAt ? (
            <p role="status">{t("confirmed", { when: time(message.confirmedAt) })}</p>
          ) : (
            <>
              <p className="text-sm text-muted">{t("confirmHelp")}</p>
              <ActionForm action="platform-message-confirm">
                <input type="hidden" name="messageId" value={messageId} />
                <button type="submit" className={buttonClass}>
                  {t("confirm")}
                </button>
              </ActionForm>
            </>
          )}
        </section>
      ) : null}
    </article>
  );
}
