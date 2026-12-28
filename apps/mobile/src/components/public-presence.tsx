// SPDX-License-Identifier: AGPL-3.0-only
// "På föreningens webbplats" in the app's privacy page (P3.11 part C, ADR
// 0077, decisions 4 and 5): the yes to a picture, a name and a contact, each
// with its text, the child's own and the guardian's shown apart since both
// are needed at that age; and "Här syns du", what everyone on the internet
// can see about oneself and one's wards, removed with one tap.
import { type ConsentStatus, isPublicationPurpose, personLabel } from "@laganda/shared";
import { Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { useAppearances, useRemoveAppearance } from "../api/public-posts.ts";
import {
  useChangeConsent,
  useClientInfo,
  useConfirmConsent,
  useMyConsents,
} from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { hasFeature } from "../state/client-info.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { ErrorView } from "./error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { Body, Button, LinkButton, Loading, Muted, Row, Section } from "./ui.tsx";

/** Who has said yes: the person, a guardian; null: that one's yes is not a question here. */
export function yesesOf(p: Pick<ConsentStatus, "consent" | "waitingFor" | "guardianConfirmed">): {
  person: boolean | null;
  guardian: boolean | null;
} {
  const guardian = p.consent?.source === "guardian" || p.guardianConfirmed === true;
  const person = p.consent !== null && !(p.consent.source === "guardian");
  const both = p.waitingFor != null || p.guardianConfirmed === true;
  return {
    person: person || both ? person : null,
    guardian: guardian || both ? guardian : null,
  };
}

export function PublicPresence({ meId }: { meId: string }) {
  const info = useClientInfo().data;
  const { viewingAs } = useSession();
  return (
    <>
      <PublicationConsents meId={meId} />
      {/* An older server has no such list; it is one's own, never a ward's view. */}
      {viewingAs === null && hasFeature(info, "public.posts") ? <Appearances meId={meId} /> : null}
    </>
  );
}

function PublicationConsents({ meId }: { meId: string }) {
  const t = useTranslations();
  // The page's consents say what went wrong with them; here only what there is.
  const clubs = useMyConsents().data?.clubs ?? [];
  const asked = clubs
    .map((club) => ({
      ...club,
      people: club.people
        .map((p) => ({ ...p, purposes: p.purposes.filter((x) => isPublicationPurpose(x.purpose)) }))
        .filter((p) => p.purposes.length > 0),
    }))
    .filter((club) => club.people.length > 0);
  return asked.map((club) => (
    <Section
      key={club.clubId}
      title={t("publicPosts.app.onWebsiteOf", { club: club.clubName })}
      testID={`publication-${club.clubId}`}
    >
      {club.people.map(({ person, purposes }) => (
        <View key={person.id}>
          <Row>
            <Body style={{ fontWeight: "600" }}>
              {person.id === meId ? t("privacy.me") : personLabel(person)}
            </Body>
          </Row>
          {purposes.map((p) => (
            <OneConsent
              key={p.purpose}
              clubId={club.clubId}
              personId={person.id}
              name={person.id === meId ? t("privacy.me") : personLabel(person)}
              status={p}
              text={club.texts.find((x) => x.purpose === p.purpose)}
            />
          ))}
        </View>
      ))}
    </Section>
  ));
}

function OneConsent({
  clubId,
  personId,
  name,
  status: p,
  text,
}: {
  clubId: string;
  personId: string;
  name: string;
  status: ConsentStatus;
  text: { textVersion: string; body: string } | undefined;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const change = useChangeConsent();
  const confirm = useConfirmConsent();
  const yes = yesesOf(p);
  const testID = `consent-${personId}-${p.purpose}`;
  const answer = (given: boolean) =>
    t(given ? "publicPosts.app.saidYes" : "publicPosts.app.notYet");
  return (
    <Row testID={testID}>
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "600" }}>{t(`consentPurposes.${p.purpose}`)}</Body>
        {!p.applicable ? <Muted>{t("privacy.notApplicable")}</Muted> : null}
        {text ? <Muted>{text.body}</Muted> : null}
        {p.applicable && yes.person === null && yes.guardian === null ? (
          <Body>{t("privacy.notGiven")}</Body>
        ) : null}
        {yes.person !== null ? (
          <Body testID={`${testID}-person`}>{`${name}: ${answer(yes.person)}`}</Body>
        ) : null}
        {yes.guardian !== null ? (
          <Body testID={`${testID}-guardian`}>
            {`${t("publicPosts.app.guardian")}: ${answer(yes.guardian)}`}
          </Body>
        ) : null}
        {p.waitingFor ? (
          <Muted testID={`${testID}-waiting`}>
            {t(
              p.waitingFor === "guardian"
                ? "privacy.waitingForGuardian"
                : "privacy.waitingForPerson",
            )}
          </Muted>
        ) : null}
        {p.consent && !p.consent.current ? <Muted>{t("privacy.newText")}</Muted> : null}
        {change.isError || confirm.isError ? (
          <FormError errors={formErrorsOf(change.error ?? confirm.error)} />
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
          {p.mayConfirm ? (
            <Button
              label={t("privacy.confirm")}
              onPress={() => confirm.mutate({ clubId, personId, purpose: p.purpose })}
              busy={confirm.isPending}
              testID={`${testID}-confirm`}
            />
          ) : null}
          {p.mayGive && text ? (
            <Button
              label={t("privacy.give")}
              onPress={() =>
                change.mutate({ clubId, personId, purpose: p.purpose, give: text.textVersion })
              }
              busy={change.isPending}
              testID={`${testID}-give`}
            />
          ) : null}
          {p.mayWithdraw ? (
            <Button
              kind="secondary"
              label={t("privacy.withdraw")}
              onPress={() => change.mutate({ clubId, personId, purpose: p.purpose, give: null })}
              busy={change.isPending}
              testID={`${testID}-withdraw`}
            />
          ) : null}
        </View>
      </View>
    </Row>
  );
}

function Appearances({ meId }: { meId: string }) {
  const t = useTranslations("publicPosts.appearances");
  const tAll = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const online = useOnline();
  const shown = useAppearances(true);
  const remove = useRemoveAppearance();
  const pages = shown.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const squads = pages[0]?.squads ?? [];
  const who = (person: (typeof items)[number]["person"]) =>
    person.id === meId ? tAll("privacy.me") : personLabel(person);
  const open = (path: string) => void Linking.openURL(webUrl(path));
  return (
    <Section title={t("title")} testID="appearances">
      <Muted>{t("intro")}</Muted>
      {remove.isError ? <FormError errors={formErrorsOf(remove.error)} /> : null}
      {remove.isSuccess ? <Muted testID="appearance-removed">{t("removed")}</Muted> : null}
      {!shown.data ? (
        shown.isError ? (
          <ErrorView error={shown.error} onRetry={() => void shown.refetch()} />
        ) : (
          <Loading label={tAll("common.loading")} />
        )
      ) : items.length === 0 && squads.length === 0 ? (
        <Body testID="appearances-none">{t("none")}</Body>
      ) : null}
      {squads.map((s) => (
        <Row key={`${s.person.id}:${s.path}`} testID="appearance-squad">
          <Body style={{ fontWeight: "600" }}>{who(s.person)}</Body>
          <LinkButton label={`${s.group} · ${s.club.name}`} onPress={() => open(s.path)} />
          <Muted>{t("squad")}</Muted>
        </Row>
      ))}
      {items.map((a, i) => (
        <Row key={a.id} last={i === items.length - 1} testID={`appearance-${a.id}`}>
          <View style={{ gap: theme.space(1) }}>
            <Body style={{ fontWeight: "600" }}>{who(a.person)}</Body>
            {a.path ? (
              <LinkButton label={a.title} onPress={() => open(a.path!)} />
            ) : (
              <Body>{a.title}</Body>
            )}
            <Muted>
              {[
                t(`kinds.${a.kind}`),
                a.group ?? a.club.name,
                a.path && a.publishedAt
                  ? format.dateTime(new Date(a.publishedAt), { dateStyle: "medium" })
                  : t("notShown"),
              ].join(" · ")}
            </Muted>
            <Button
              kind="secondary"
              label={t(`remove.${a.kind}`)}
              onPress={() => remove.mutate(a.id)}
              disabled={!online}
              testID={`appearance-${a.id}-remove`}
            />
          </View>
        </Row>
      ))}
      {!online && items.length > 0 ? <Muted>{tAll("mobile.needsConnection")}</Muted> : null}
      {shown.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("more")}
          onPress={() => void shown.fetchNextPage()}
          busy={shown.isFetchingNextPage}
          testID="appearances-more"
        />
      ) : null}
    </Section>
  );
}
