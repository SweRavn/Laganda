// SPDX-License-Identifier: AGPL-3.0-only
// A forum on any subject (P3.42 part C1): what it is and who moderates it, the
// ways in and out, and its threads for whoever reads there. How many members
// there are, never who. Moderating is done on the web.
import { profileName } from "@laganda/i18n";
import { FORUM_SUBJECT_THREAD_KINDS } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { usePrefetchForumChat } from "../../../../api/forum-chat.ts";
import {
  type ForumStep,
  type SubjectForum,
  useForumStep,
  useSubjectForum,
} from "../../../../api/forums.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { ForumStopped, openMyForum, saySo } from "../../../../components/forum.tsx";
import { ForumChatRow } from "../../../../components/forum-chat.tsx";
import { ForumThreads, useThreadList } from "../../../../components/forum-threads.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { webUrl } from "../../../../web-url.ts";
import NotFound from "../../../+not-found.tsx";

export default function SubjectForumScreen() {
  const forumId = useIdParam("forumId");
  return forumId ? <Subject forumId={forumId} /> : <NotFound />;
}

function Subject({ forumId }: { forumId: string }) {
  const all = useTranslations();
  const t = useTranslations("appForums");
  const online = useOnline();
  const query = useSubjectForum(forumId);
  const forum = query.data;
  const threads = useThreadList(forum?.reads ? forum : undefined);
  const step = useForumStep(forumId);
  usePrefetchForumChat(forum);
  // Whoever has just left it is on the way to the list.
  const gone = step.isPending || step.data?.there === false;
  if (!forum) {
    if (query.isError) {
      return (
        <Screen>
          <ErrorView error={query.error} onRetry={() => void query.refetch()} />
        </Screen>
      );
    }
    return forum === null && !query.isFetching && !gone ? (
      <NotFound />
    ) : (
      <Loading label={all("common.loading")} />
    );
  }
  const take = (next: ForumStep) =>
    step.mutate(next, {
      onSuccess: ({ there, asked }) => {
        if (!there) router.replace("/forums");
        saySo(t(`done.${doneOf(next, asked)}`));
      },
    });
  const { activity } = forum;
  const writes = forum.reads && !forum.stop;
  return (
    <Screen
      testID="subject-forum-screen"
      refreshing={query.isRefetching}
      onRefresh={() =>
        void Promise.all([query.refetch(), ...(forum.reads ? [threads.list.refetch()] : [])])
      }
    >
      <View style={{ gap: 4 }}>
        <Heading>{forum.name}</Heading>
        <Muted>
          {[
            ...(activity ? [profileName(all, { key: activity, name: activity })] : []),
            ...(forum.district ? [forum.district] : []),
            t(`entries.${forum.entry}`),
            ...(forum.members === null ? [] : [t("members", { count: forum.members })]),
          ].join(" · ")}
        </Muted>
        <Body>{forum.description}</Body>
      </View>
      {/* What stops one from writing says it too, where one reads. */}
      {forum.state === "open" || (forum.reads && forum.stop === "closed") ? null : (
        <Body testID="subject-forum-state">{t(`states.${forum.state}`)}</Body>
      )}
      {forum.closedReason ? <Body>{t("closedReason", { reason: forum.closedReason })}</Body> : null}
      {forum.reads ? <ForumStopped forum={forum} /> : null}
      <FormError errors={formErrorsOf(step.error)} />
      {online ? null : <Muted testID="forum-offline">{all("mobile.needsConnection")}</Muted>}
      {forum.askedToModerate ? (
        <Section title={t("moderate.title")} testID="forum-asked">
          <Row last>
            <Body>{t("moderate.text")}</Body>
            <Button
              label={t("moderate.yes")}
              disabled={!online || step.isPending}
              onPress={() => take({ kind: "moderate", accept: true })}
              testID="forum-moderate-yes"
            />
            <Button
              kind="secondary"
              label={t("moderate.no")}
              disabled={!online || step.isPending}
              onPress={() => take({ kind: "moderate", accept: false })}
              testID="forum-moderate-no"
            />
          </Row>
        </Section>
      ) : null}
      <WayIn forum={forum} disabled={!online || step.isPending} onStep={take} />
      {forum.moderates ? (
        <View>
          <LinkButton
            label={t("moderate.web")}
            onPress={() => void Linking.openURL(webUrl(`/forums/${forumId}/moderate`))}
            testID="forum-moderate-web"
          />
          <Muted>{t("moderate.webHint")}</Muted>
        </View>
      ) : null}
      <ForumChatRow forum={forum} />
      {writes ? (
        <Button
          label={all("forum.new.title")}
          onPress={() => router.push(`/forums/${forumId}/new`)}
          testID="forum-new"
        />
      ) : null}
      {forum.reads ? (
        <ForumThreads forum={forum} kinds={FORUM_SUBJECT_THREAD_KINDS} threads={threads} />
      ) : null}
      {forum.moderators.length > 0 ? (
        <Section title={t("moderators")} testID="forum-moderators">
          {forum.moderators.map(({ name, club }, i) => (
            <Row key={`${i}-${name}`} last={i === forum.moderators.length - 1}>
              <Body>{club ? all("forum.byline", { name, club }) : name}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {forum.reads ? (
        <View>
          <LinkButton label={all("forum.mine.title")} onPress={openMyForum} testID="forum-mine" />
          <Muted>{all("forum.mine.onWeb")}</Muted>
        </View>
      ) : null}
      {forum.member ? (
        <Button
          kind="secondary"
          label={t("leave.open")}
          disabled={!online || step.isPending}
          onPress={() =>
            Alert.alert(
              t("leave.title"),
              [t("leave.text"), ...(forum.moderates ? [t("leave.moderates")] : [])].join(" "),
              [
                { text: all("mobile.cancelAction"), style: "cancel" },
                {
                  text: t("leave.yes"),
                  style: "destructive",
                  onPress: () => take({ kind: "leave" }),
                },
              ],
            )
          }
          testID="forum-leave"
        />
      ) : null}
      {forum.reads ? null : <DataAge updatedAt={query.dataUpdatedAt} />}
    </Screen>
  );
}

const doneOf = (step: ForumStep, asked: boolean) => {
  if (step.kind === "join") return asked ? "asked" : "joined";
  if (step.kind === "moderate") return step.accept ? "moderating" : "saidNo";
  return step.kind === "leave" ? "left" : step.kind === "decline" ? "declined" : "takenBack";
};

/** Join, ask to join, or take the request back; and the invitations to one's clubs. */
function WayIn({
  forum,
  disabled,
  onStep,
}: {
  forum: SubjectForum;
  disabled: boolean;
  onStep: (step: ForumStep) => void;
}) {
  const all = useTranslations();
  const t = useTranslations("appForums");
  const { invitations } = forum;
  const [chosen, setChosen] = useState<string | null>(null);
  const invited = (clubId: string) => invitations.some((i) => i.club.id === clubId);
  const club =
    forum.joinFrom.find((c) => c.id === chosen) ??
    forum.joinFrom.find((c) => invited(c.id)) ??
    forum.joinFrom[0];
  const takesMembers = forum.state === "open" || forum.state === "unmoderated";
  // Nobody with a protected identity is a member; whoever is asked to moderate becomes one so.
  const mayJoin =
    club !== undefined &&
    takesMembers &&
    !forum.member &&
    !forum.askedToModerate &&
    forum.stop !== "protected";
  const straightIn = club !== undefined && (forum.entry === "open" || invited(club.id));
  const answered = forum.request !== null && !straightIn;
  if (!mayJoin && invitations.length === 0 && forum.request === null) return null;
  return (
    <View style={{ gap: 12 }} testID="forum-way-in">
      {invitations.length > 0 ? (
        <Body>{t("invited.text", { clubs: invitations.map((i) => i.club.name).join(", ") })}</Body>
      ) : null}
      {mayJoin && forum.joinFrom.length > 1 && (invitations.length > 0 || !answered) ? (
        <Choice
          label={t("join.from")}
          name="forum-join-from"
          options={forum.joinFrom.map((c) => ({ value: c.id, label: c.name }))}
          value={club.id}
          onChange={setChosen}
        />
      ) : null}
      {mayJoin && !answered ? (
        <>
          <Muted>{t(`entryHelp.${forum.entry}`)}</Muted>
          <Muted>{t("join.seen")}</Muted>
          <Button
            label={t(straightIn ? "join.now" : "join.ask")}
            disabled={disabled}
            onPress={() => onStep({ kind: "join", clubId: club.id })}
            testID="forum-join"
          />
        </>
      ) : null}
      {forum.request === "waiting" ? (
        <>
          <Body testID="forum-requested">{t("join.waiting")}</Body>
          <Button
            kind="secondary"
            label={t("join.takeBack")}
            disabled={disabled}
            onPress={() => onStep({ kind: "takeBack" })}
            testID="forum-take-back"
          />
        </>
      ) : forum.request === "refused" ? (
        <Body testID="forum-refused">{all("joinErrors.forum_request_refused")}</Body>
      ) : null}
      {invitations.map(({ id, club: c }) => (
        <Button
          key={id}
          kind="secondary"
          label={t("invited.decline", { club: c.name })}
          disabled={disabled}
          onPress={() =>
            Alert.alert(t("invited.title", { club: c.name }), t("invited.declineText"), [
              { text: all("mobile.cancelAction"), style: "cancel" },
              {
                text: t("invited.yes"),
                style: "destructive",
                onPress: () => onStep({ kind: "decline", clubId: c.id, invitationId: id }),
              },
            ])
          }
          testID={`forum-decline-${c.id}`}
        />
      ))}
    </View>
  );
}
