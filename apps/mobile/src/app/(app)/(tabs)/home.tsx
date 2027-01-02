// SPDX-License-Identifier: AGPL-3.0-only
// Clubs and groups (from My schedule, the start screen, P1.4): my clubs
// (with the club switcher), my groups, my children's groups,
// and the "viewing as" switcher for guardians. People without a club see the
// onboarding placeholder. Requests run in parallel; cached data shows first.
// Since P2.7g the "Mer" tab: also "Närvaro" for leaders and the links that
// have no tab of their own. Since P3.34 under three headings: "Att göra",
// "Min familj" (with fees) and "Föreningar"; help last.

import { clubRoleName, enumKey, groupFunctionName, ownRoleName } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import type { ReactNode } from "react";
import { Linking, View } from "react-native";
import { useLocale, useTimeZone, useTranslations } from "use-intl";

import { useMyDevelopment } from "../../../api/development-plans.ts";
import { usePrefetchTraining } from "../../../api/my-training.ts";
import {
  useClientInfo,
  useMe,
  useMyClubs,
  useMyGroups,
  useMyWards,
  useUnreadCount,
} from "../../../api/queries.ts";
import { usePrefetchProgrammes } from "../../../api/training-programmes.ts";
import { isLeaderFunction } from "../../../components/attendance-logic.ts";
import { ClubMark } from "../../../components/club-mark.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { HelpAndSupportLink, SmallAppsLink } from "../../../components/help.tsx";
import { RoleBadge } from "../../../components/role-badge.tsx";
import { todayDate } from "../../../components/today.ts";
import {
  Body,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { hasFeature } from "../../../state/client-info.ts";
import { useCurrentClub } from "../../../state/club.tsx";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import { webUrl } from "../../../web-url.ts";

/** A heading with the places one goes to from it. */
function Links({
  title,
  links,
  testID,
  children,
}: {
  title: string;
  links: readonly { label: string; href: string; testID: string }[];
  testID: string;
  children?: ReactNode;
}) {
  return (
    <Section title={title} testID={testID}>
      {links.map((link, index) => (
        <Row
          key={link.href}
          onPress={() => router.push(link.href)}
          accessibilityLabel={link.label}
          last={!children && index === links.length - 1}
          testID={link.testID}
        >
          <Body>{link.label}</Body>
        </Row>
      ))}
      {children}
    </Section>
  );
}

/** A new club is started on the web: says so, and leads there, to those who may start or ask for one. */
function NewClubOnTheWeb() {
  const t = useTranslations();
  const theme = useTheme();
  const starts = useMe().data?.clubCreation;
  // An older server, or what was kept from before the field, does not say: then nothing.
  if (starts !== "create" && starts !== "request") return null;
  return (
    <View style={{ paddingTop: theme.space(2) }}>
      <Muted>{t("mobile.newClub.text")}</Muted>
      <LinkButton
        label={t("mobile.newClub.link")}
        onPress={() => void Linking.openURL(webUrl("/clubs/new"))}
        testID="new-club-on-web"
      />
    </View>
  );
}

export default function Home() {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const { viewingAs, setViewingAs } = useSession();
  // All four in parallel (no waterfall).
  const me = useMe();
  const clubs = useMyClubs();
  const groups = useMyGroups();
  const wards = useMyWards();
  const { club: current, setClub } = useCurrentClub();
  const info = useClientInfo();
  const inbox = hasFeature(info.data, "notifications.inbox");
  const unread = useUnreadCount(inbox);

  usePrefetchTraining(me.data?.myTraining === true, useTimeZone() ?? "UTC", todayDate());
  usePrefetchProgrammes(me.data?.myTraining === true);
  const development = useMyDevelopment();

  const refreshing = me.isRefetching || clubs.isRefetching || groups.isRefetching;
  const refresh = () => {
    void me.refetch();
    void clubs.refetch();
    void groups.refetch();
    void wards.refetch();
    void unread.refetch();
    development.refetch();
  };

  const settingsLink = (
    <View style={{ flexDirection: "row", gap: theme.space(2) }}>
      {inbox ? (
        <LinkButton
          label={
            unread.data
              ? `${t("notifications.title")} (${unread.data >= 100 ? "99+" : unread.data})`
              : t("notifications.title")
          }
          onPress={() => router.push("/notifications")}
          testID="open-notifications"
        />
      ) : null}
      <LinkButton
        label={t("mobile.settings")}
        onPress={() => router.push("/settings")}
        testID="open-settings"
      />
    </View>
  );

  if (!clubs.data && !groups.data) {
    if (clubs.isError)
      return (
        <Screen>
          <ErrorView error={clubs.error} onRetry={refresh} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }

  const myClubs = clubs.data?.clubs ?? [];
  const actingWards = (wards.data?.wards ?? []).filter((w) => w.rights.includes("act_on_behalf"));

  return (
    <Screen refreshing={refreshing} onRefresh={refresh} testID="home-screen">
      <Stack.Screen options={{ headerRight: () => settingsLink }} />
      {me.data ? (
        <Body style={{ fontSize: theme.type.title, fontWeight: "700" }}>
          {t("home.greeting", { name: personLabel(me.data.person) })}
        </Body>
      ) : null}
      <DataAge updatedAt={clubs.dataUpdatedAt} />
      <Links
        title={t("mobile.easier.toDo")}
        testID="more-to-do"
        links={[
          // "Närvaro" (P2.7g): the sessions of my groups waiting for attendance.
          ...((groups.data?.groups ?? []).some((g) => g.functions.some(isLeaderFunction))
            ? [{ label: t("attendance.title"), href: "/attendance", testID: "open-attendance" }]
            : []),
          // Action items from meetings (P2.4).
          { label: t("nav.tasks"), href: "/tasks", testID: "open-tasks" },
          // Drives and booked seats (P2.5).
          { label: t("nav.carpools"), href: "/carpools", testID: "open-carpools" },
          // Something bought or driven for a club (P3.9).
          { label: t("expenses.mine"), href: "/expenses", testID: "open-my-expenses" },
          { label: t("nav.documents"), href: "/documents", testID: "open-documents" },
          // Was in the schedule's header, which has the bell instead (P3.34 part B).
          { label: t("events.title"), href: "/events", testID: "open-events" },
        ]}
      />
      {/* Fees and family were in the settings, where few looked (P3.34 A4). */}
      <Links
        title={t("mobile.easier.myFamily")}
        testID="more-family"
        links={[
          // Own workouts (P3.25), only where the server has it switched on.
          ...(me.data?.myTraining
            ? [{ label: t("myTraining.title"), href: "/my-training", testID: "open-my-training" }]
            : []),
          // Plans for one's development (P3.41), only where there is something to show.
          ...(development.items.length > 0
            ? [
                {
                  label: t("developmentPlans.title"),
                  href: "/development" as const,
                  testID: "open-development",
                },
              ]
            : []),
          { label: t("payments.title"), href: "/settings/payments", testID: "open-payments" },
          { label: t("family.title"), href: "/settings/family", testID: "open-family" },
          // Applications, waiting lists and hand-overs (P3.2, #17).
          {
            label: t("mobile.joining.applications"),
            href: "/me/applications",
            testID: "open-applications",
          },
        ]}
      >
        {actingWards.length > 0 ? (
          <>
            <Muted style={{ paddingTop: theme.space(2) }}>{t("viewingAs.label")}</Muted>
            {[null, ...actingWards].map((ward, index) => {
              const id = ward?.person.id ?? null;
              const selected = viewingAs === id;
              return (
                <Row
                  key={id ?? "self"}
                  onPress={() => setViewingAs(id)}
                  accessibilityLabel={ward ? personLabel(ward.person) : t("viewingAs.self")}
                  last={index === actingWards.length}
                  testID={`viewing-as-${id ?? "self"}`}
                >
                  <Body style={{ fontWeight: selected ? "700" : "400" }}>
                    {ward ? personLabel(ward.person) : t("viewingAs.self")}
                    {selected ? ` · ${t("mobile.selected")}` : ""}
                  </Body>
                </Row>
              );
            })}
          </>
        ) : null}
      </Links>

      {myClubs.length === 0 ? (
        <Section title={t("onboarding.title")}>
          <EmptyState title={t("onboarding.text")} body={t("onboarding.findClubText")} />
          {/* Joining in the app (P3.2, #17); a new club is started on the web, below. */}
          <LinkButton
            label={t("onboarding.findClub")}
            onPress={() => router.push("/join/find")}
            testID="onboarding-find-club"
          />
          <LinkButton
            label={t("onboarding.haveCode")}
            onPress={() => router.push("/join/code")}
            testID="onboarding-have-code"
          />
          <NewClubOnTheWeb />
        </Section>
      ) : (
        <Section title={t("mobile.clubs")} testID="more-clubs">
          {myClubs.map((entry, index) => {
            const selected = current?.club.id === entry.club.id;
            return (
              <Row
                key={entry.club.id}
                onPress={() => {
                  setClub(entry.club.id);
                  router.push(`/clubs/${entry.club.id}`);
                }}
                accessibilityLabel={entry.club.name}
                last={index === myClubs.length - 1}
                testID={`club-${entry.club.id}`}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
                  <ClubMark look={entry.club.look} />
                  <Body style={{ fontWeight: "600", flex: 1 }}>
                    {entry.club.name}
                    {selected && myClubs.length > 1 ? ` · ${t("mobile.currentClub")}` : ""}
                  </Body>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(1) }}>
                  {entry.membership ? (
                    <RoleBadge label={t(enumKey("membershipStatus", entry.membership.status))} />
                  ) : null}
                  {entry.roles.map((role, i) => (
                    <RoleBadge
                      key={i}
                      tone="accent"
                      label={clubRoleName(t, locale, role, entry.roleNames?.[i])}
                    />
                  ))}
                </View>
              </Row>
            );
          })}
          <NewClubOnTheWeb />
        </Section>
      )}

      <Section title={t("home.myGroups")}>
        {(groups.data?.groups ?? []).length === 0 ? (
          <EmptyState title={t("home.noGroups")} />
        ) : (
          (groups.data?.groups ?? []).map((entry, index, all) => (
            <Row
              key={entry.group.id}
              onPress={() => router.push(`/groups/${entry.group.id}`)}
              last={index === all.length - 1}
              testID={`group-${entry.group.id}`}
            >
              <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>
                {entry.group.name}
              </Body>
              <Muted>{`${t(enumKey("kinds", entry.group.kind))} · ${entry.club.name}`}</Muted>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(1) }}>
                {entry.functions.map((fn, i) => (
                  <RoleBadge
                    key={i}
                    tone={fn === "member" ? "neutral" : "accent"}
                    label={groupFunctionName(
                      t,
                      null,
                      fn,
                      ownRoleName(locale, entry.roleNames?.[i]),
                    )}
                  />
                ))}
              </View>
            </Row>
          ))
        )}
      </Section>

      {(groups.data?.wards ?? []).map((ward) => {
        const person = wards.data?.wards.find((w) => w.person.id === ward.personId)?.person;
        if (!person) return null;
        return (
          <Section key={ward.personId} title={t("home.wardGroups", { name: personLabel(person) })}>
            {ward.groups.length === 0 ? (
              <EmptyState title={t("home.noWardGroups")} />
            ) : (
              ward.groups.map((entry, index) => (
                <Row
                  key={entry.group.id}
                  onPress={() => router.push(`/groups/${entry.group.id}`)}
                  last={index === ward.groups.length - 1}
                >
                  <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>
                    {entry.group.name}
                  </Body>
                  <Muted>{entry.club.name}</Muted>
                </Row>
              ))
            )}
          </Section>
        );
      })}
      <HelpAndSupportLink />
      <SmallAppsLink />
    </Screen>
  );
}
