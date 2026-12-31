// SPDX-License-Identifier: AGPL-3.0-only
// Another club's request to move a match, as the asked team sees it (P3.42
// part D): its answer for every time, which match in its own calendar it is
// about, and what became of it. Nothing about the other teams but how many.
import type { AskedMatchMove, AskedMatchMoveList } from "@laganda/shared";
import { router } from "expo-router";
import { useEffect } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useTranslations } from "use-intl";

import { type AnswerDraft, useAnswerMatchMove, useMatchMoveDraft } from "../api/match-moves.ts";
import { isOpen, isRunning } from "../api/match-moves-cache.ts";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { CanChoice, InTheWayList, Problem, Radio, Said, useMoveTime } from "./match-moves.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, Heading, LinkButton, Muted, Row, Section } from "./ui.tsx";

type Listed = AskedMatchMoveList["items"][number];

/** Closed by its time also before the server has said so. */
const stateOf = (asked: Pick<Listed, "state" | "expiresAt">) =>
  asked.state === "open" && !isOpen(asked) ? "expired" : asked.state;

function useStateText() {
  const t = useTranslations("appMatchMoves.asked");
  return (asked: Listed): string => {
    const state = stateOf(asked);
    if (state === "open") return t(asked.answeredAt ? "answered" : "waiting");
    return t(state === "applying" || state === "moved" ? "decided" : "over");
  };
}

export function AskedRow({
  asked,
  last,
  onPress,
}: {
  asked: Listed;
  last: boolean;
  onPress: () => void;
}) {
  const t = useTranslations("appMatchMoves");
  const time = useMoveTime(asked.timeZone);
  const state = useStateText()(asked);
  const text = t("asked.from", { team: asked.team, club: asked.club, time: time(asked.from) });
  const waits = stateOf(asked) === "open" && !asked.answeredAt;
  const until = waits ? t("asked.until", { time: time({ startsAt: asked.expiresAt }) }) : null;
  return (
    <Row
      last={last}
      onPress={onPress}
      accessibilityLabel={[`${state}.`, text, until].filter(Boolean).join(" ")}
      testID={`asked-match-move-${asked.id}`}
    >
      <Body style={{ fontWeight: waits ? "700" : "400" }}>{state}</Body>
      <Body>{text}</Body>
      {until ? <Muted>{until}</Muted> : null}
    </Row>
  );
}

export function AskedView({ groupId, asked }: { groupId: string; asked: AskedMatchMove }) {
  const t = useTranslations("appMatchMoves");
  const theme = useTheme();
  const time = useMoveTime(asked.timeZone);
  const open = isOpen(asked);
  const state = stateOf(asked);
  useProtectScreen(asked.answeredBy?.protected === true, `asked-match-move-${asked.id}`);
  return (
    <View style={{ gap: theme.layout.sections }} testID={`asked-${state}`}>
      <Heading>
        {t("asked.from", { team: asked.team, club: asked.club, time: time(asked.from) })}
      </Heading>
      <View style={{ gap: theme.space(1) }}>
        {asked.opponent ? <Muted>{t("asked.opponent", { opponent: asked.opponent })}</Muted> : null}
        <Body testID="asked-by">
          {t("asked.askedBy", { who: asked.askedBy?.name ?? t("leader") })}
        </Body>
        <Body>{t("request.why", { reason: t(`reasons.${asked.reason}`) })}</Body>
        {asked.words && isRunning(asked) ? (
          <>
            <Muted>{t("asked.words")}</Muted>
            <Body testID="asked-words">{asked.words}</Body>
          </>
        ) : null}
        {asked.otherTeams > 0 ? (
          <Muted>{t("asked.others", { count: asked.otherTeams })}</Muted>
        ) : null}
        {open ? (
          <Body style={{ fontWeight: "600" }}>
            {t("asked.until", { time: time({ startsAt: asked.expiresAt }) })}
          </Body>
        ) : null}
      </View>
      {open ? null : <Outcome asked={asked} state={state} />}
      {asked.answeredAt && asked.answeredBy ? (
        <View>
          <Muted>{t("asked.answeredBy", { time: time({ startsAt: asked.answeredAt }) })}</Muted>
          <PersonName person={asked.answeredBy} />
        </View>
      ) : null}
      {open ? (
        <AnswerForm groupId={groupId} asked={asked} />
      ) : asked.answeredAt ? (
        <Section testID="asked-our-answer">
          {asked.times.map((x, i) => (
            <Row key={x.id} last={i === asked.times.length - 1}>
              <OurAnswer time={time(x)} can={x.can} id={x.id} />
            </Row>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function OurAnswer({ time, can, id }: { time: string; can: boolean | null; id: string }) {
  const t = useTranslations("appMatchMoves.answer");
  const answer = t(can === null ? "noAnswer" : can ? "can" : "cannot");
  return <Said can={can} text={t("said", { time, answer })} testID={`our-answer-${id}`} />;
}

/** What became of the request, and of the match in our calendar. */
function Outcome({ asked, state }: { asked: AskedMatchMove; state: AskedMatchMove["state"] }) {
  const t = useTranslations("appMatchMoves");
  const time = useMoveTime(asked.timeZone);
  const chosen = asked.times.find((x) => x.id === asked.chosenTimeId);
  const { activityId, outcome } = asked;
  return (
    <Section testID="asked-outcome">
      <Row last>
        {chosen && (state === "moved" || state === "applying") ? (
          <Body style={{ fontWeight: "600" }}>{t("outcome.chosen", { time: time(chosen) })}</Body>
        ) : null}
        {state === "moved" ? (
          <Body testID="asked-outcome-text">{t(`outcome.${outcome ?? "pending"}`)}</Body>
        ) : state === "open" ? null : (
          <Body testID="asked-outcome-text">{t(`outcome.${state}`)}</Body>
        )}
        {state === "moved" || state === "applying" ? <Muted>{t("rules")}</Muted> : null}
        {activityId && outcome !== "gone" ? (
          <LinkButton
            label={t("outcome.openMatch")}
            onPress={() => router.push(`/activities/${activityId}`)}
            testID="asked-open-match"
          />
        ) : null}
      </Row>
    </Section>
  );
}

/** Which of our activities the match is; undefined: nobody has said. */
const pointedOut = (asked: AskedMatchMove): string | null | undefined =>
  asked.calendar === "not_there"
    ? null
    : asked.candidates.some((c) => c.activityId === asked.activityId)
      ? asked.activityId
      : undefined;

function AnswerForm({ groupId, asked }: { groupId: string; asked: AskedMatchMove }) {
  const t = useTranslations("appMatchMoves");
  const theme = useTheme();
  const online = useOnline();
  const time = useMoveTime(asked.timeZone);
  const send = useAnswerMatchMove(groupId, asked.id);
  const {
    draft,
    change: write,
    clear,
  } = useMatchMoveDraft<AnswerDraft>(`answer:${asked.id}`, { can: {} }, asked.expiresAt);
  const changed = Object.keys(draft.can).length > 0 || draft.activityId !== undefined;
  // A colleague's answer is seen before it is replaced: the server asks for the same.
  const seen = changed && draft.seen !== undefined ? draft.seen : asked.answeredAt;
  // Not while our own is on its way: its answer comes before the draft has gone.
  const overtaken = !send.isPending && seen !== asked.answeredAt;
  const said = t("answer.changed");
  useEffect(() => {
    if (overtaken) AccessibilityInfo.announceForAccessibility(said);
  }, [overtaken, said]);
  const edit = (to: Partial<AnswerDraft>) => write({ seen, ...to });
  const match = draft.activityId !== undefined ? draft.activityId : pointedOut(asked);
  const answers = asked.times.map((x) => ({ timeId: x.id, can: draft.can[x.id] ?? x.can }));
  const every = answers.every((x) => x.can !== null);
  const submit = () =>
    send.mutate(
      {
        answers: answers.map((x) => ({ timeId: x.timeId, can: x.can === true })),
        ...(match === undefined ? {} : { activityId: match }),
        seenAnsweredAt: seen,
      },
      {
        onSuccess: () => {
          clear();
          AccessibilityInfo.announceForAccessibility(t("answer.saved"));
        },
      },
    );
  if (overtaken) {
    return (
      <View style={{ gap: theme.space(2) }} testID="answer-overtaken">
        <Problem>{said}</Problem>
        {asked.times.map((x) => (
          <OurAnswer key={x.id} time={time(x)} can={x.can} id={x.id} />
        ))}
        <Button
          label={t("answer.keepTheirs")}
          onPress={() => {
            clear();
            send.reset();
          }}
          testID="answer-keep-theirs"
        />
        <Button
          kind="secondary"
          label={t("answer.useMine")}
          onPress={() => {
            write({ seen: asked.answeredAt });
            send.reset();
          }}
          testID="answer-use-mine"
        />
      </View>
    );
  }
  return (
    <View style={{ gap: theme.layout.sections }} testID="answer-form">
      <Section title={t("answer.title")}>
        <Row>
          <Muted>{t("answer.forTeam")}</Muted>
        </Row>
        {asked.times.map((x, i) => (
          <Row key={x.id} last={i === asked.times.length - 1}>
            <Body style={{ fontWeight: "600" }}>{time(x)}</Body>
            <InTheWayList items={x.inTheWay} timeZone={asked.timeZone} />
            <CanChoice
              time={time(x)}
              value={draft.can[x.id] ?? x.can}
              onChange={(can) => edit({ can: { ...draft.can, [x.id]: can } })}
              testID={`answer-${x.id}`}
            />
          </Row>
        ))}
      </Section>
      <Section title={t("answer.match")} testID="answer-match">
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t("answer.match")}
          style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}
        >
          <Muted>{t(asked.candidates.length > 0 ? "answer.matchHint" : "answer.matchNone")}</Muted>
          {asked.candidates.map((c) => (
            <Radio
              key={c.activityId}
              label={[
                c.opponent
                  ? `${c.title} ${t("answer.against", { opponent: c.opponent })}`
                  : c.title,
                time(c),
              ].join(", ")}
              selected={match === c.activityId}
              onPress={() => edit({ activityId: c.activityId })}
              testID={`answer-match-${c.activityId}`}
            />
          ))}
          <Radio
            label={t("answer.notThere")}
            selected={match === null}
            onPress={() => edit({ activityId: null })}
            testID="answer-match-none"
          />
          {match === null ? <Muted>{t("answer.addIt")}</Muted> : null}
        </View>
      </Section>
      <FormError errors={formErrorsOf(send.error)} />
      {every ? null : <Muted testID="answer-every">{t("answer.every")}</Muted>}
      <Button
        label={t(asked.answeredAt ? "answer.change" : "answer.send")}
        disabled={!online || !every || (asked.answeredAt !== null && !changed)}
        busy={send.isPending}
        onPress={submit}
        testID="answer-send"
      />
      {send.isSuccess && !changed ? <Body testID="answer-saved">{t("answer.saved")}</Body> : null}
    </View>
  );
}
