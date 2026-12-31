// SPDX-License-Identifier: AGPL-3.0-only
// The request to move a match, as the team that asks sees it (P3.42 part D):
// what every team has answered for each time, what the leader does with it, and
// the agreed time. Laganda never says that a move is approved.
import {
  MATCH_MOVE_LIMITS,
  type MatchMove,
  type MatchMoveStatus,
  type MatchMoveTeam,
} from "@laganda/shared";
import { router } from "expo-router";
import { AccessibilityInfo, Linking, Share, View } from "react-native";
import { useTranslations } from "use-intl";

import { type useChangeMatchMove, useMatchMoveDraft, type WordsDraft } from "../api/match-moves.ts";
import { isOpen, isRunning } from "../api/match-moves-cache.ts";
import type { Schemas } from "../api/queries.ts";
import { useTheme } from "../theme.ts";
import { ActivityPlaceStatus } from "./bookings.tsx";
import { Copyable } from "./copy-button.tsx";
import { DraftTextField, FormError, formErrorsOf, useOnline } from "./form.tsx";
import { InTheWayList, Problem, Said, useAsk, useMoveTime } from "./match-moves.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

type Change = ReturnType<typeof useChangeMatchMove>;
const say = (text: string) => AccessibilityInfo.announceForAccessibility(text);

export interface NewLink {
  askId: string;
  team: string;
  link: string;
}
export const linksOf = (status: MatchMoveStatus): NewLink[] =>
  (status.move?.teams ?? []).flatMap((team) =>
    team.link ? [{ askId: team.id, team: team.name, link: team.link }] : [],
  );

/** Hands a link to the phone's share sheet, with a text that names nobody. */
export function useShareLink(ownTeam: string, from: { startsAt: string }, timeZone: string) {
  const t = useTranslations("appMatchMoves.links");
  const time = useMoveTime(timeZone);
  return ({ link }: NewLink) =>
    void Share.share({
      message: t("message", { team: ownTeam, time: time({ startsAt: from.startsAt }), link }),
    }).catch(() => undefined);
}

/** The links that were just made. They are only on this screen, and only now. */
export function NewLinks({
  links,
  onShare,
}: {
  links: readonly NewLink[];
  onShare: (link: NewLink) => void;
}) {
  const t = useTranslations("appMatchMoves.links");
  if (links.length === 0) return null;
  return (
    <Section title={t("title")} testID="match-move-links">
      <Row>
        <Muted>{t("once")}</Muted>
      </Row>
      {links.map((link, i) => (
        <Row key={link.askId} last={i === links.length - 1}>
          <Copyable text={link.link} what={t("what", { team: link.team })}>
            <Body style={{ fontWeight: "600" }}>{link.team}</Body>
          </Copyable>
          <Button
            label={t("shareShort")}
            accessibilityLabel={t("share", { team: link.team })}
            onPress={() => onShare(link)}
            testID={`match-move-share-${link.askId}`}
          />
        </Row>
      ))}
    </Section>
  );
}

export function RequestView({
  activity,
  status,
  move,
  change,
  placeBooking,
  onLinks,
  onChosen,
}: {
  activity: Schemas["ActivityDetail"] | undefined;
  status: MatchMoveStatus;
  move: MatchMove;
  change: Change;
  /** From the choice that was just made. */
  placeBooking: MatchMoveStatus["placeBooking"];
  onLinks: (links: NewLink[]) => void;
  onChosen: (status: MatchMoveStatus) => void;
}) {
  const t = useTranslations("appMatchMoves");
  const theme = useTheme();
  const online = useOnline();
  const ask = useAsk();
  const time = useMoveTime(move.timeZone);
  const open = isOpen(move);
  const running = isRunning(move);
  // Not closed by a job yet, or read before its time was up.
  const state =
    !running && (move.state === "open" || move.state === "applying") ? "expired" : move.state;
  const chosen = move.times.find((x) => x.id === move.chosenTimeId);
  const busy = !online || change.isPending;
  const asked = move.teams.filter((team) => !team.removed);
  const everybodyHas = asked.every((team) => team.counts);
  useProtectScreen(move.askedBy?.protected === true, `match-move-${move.id}`);
  const choose = (timeId: string, when: string) =>
    ask(
      t("choose.sure", { time: when }),
      `${
        status.applyIn ? t("choose.applies", { name: status.applyIn.name }) : t("choose.moves")
      } ${t("rules")}`,
      t("choose.yes"),
      () =>
        change.mutate(
          { kind: "choose", moveId: move.id, timeId },
          {
            onSuccess: (after) => {
              onChosen(after);
              say(
                t(after.move?.state === "applying" ? "state.applying" : "state.moved", {
                  time: when,
                }),
              );
            },
          },
        ),
    );
  const place = placeBooking ?? (state === "moved" ? activity?.placeBooking : null);
  return (
    <View style={{ gap: theme.layout.sections }} testID={`match-move-${state}`}>
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "600" }} testID="match-move-state">
          {state === "open"
            ? t("state.open", { time: time({ startsAt: move.expiresAt }) })
            : state === "applying" || state === "moved"
              ? t(`state.${state}`, { time: chosen ? time(chosen) : "" })
              : t(`state.${state}`)}
        </Body>
        {state === "applying" || state === "moved" ? (
          <Muted testID="match-move-rules">{t("rules")}</Muted>
        ) : null}
      </View>
      {state === "applying" && chosen && status.applyIn ? (
        <Section testID="match-move-applying">
          <Row last>
            <Body>{t("applying.text", { name: status.applyIn.name })}</Body>
            <Muted>{t("applying.agreed")}</Muted>
            <Copyable text={time(chosen)} what={t("applying.what")}>
              <Body style={{ fontWeight: "600" }} selectable>
                {time(chosen)}
              </Body>
            </Copyable>
            {status.applyIn.link ? (
              <Button
                label={t("applying.link", { name: status.applyIn.name })}
                onPress={() => void Linking.openURL(status.applyIn!.link!).catch(() => undefined)}
                testID="match-move-apply"
              />
            ) : null}
          </Row>
        </Section>
      ) : null}
      {place && activity ? (
        <View style={{ gap: theme.space(1) }} testID="match-move-place">
          {place.status === "taken" ? (
            <Problem testID="match-move-place-taken">{t("choose.placeTaken")}</Problem>
          ) : null}
          <ActivityPlaceStatus activity={{ ...activity, placeBooking: place }} />
          {place.status === "taken" ? (
            <LinkButton
              label={t("choose.changePlace")}
              onPress={() => router.push(`/activities/edit/${activity.id}`)}
              testID="match-move-change-place"
            />
          ) : null}
        </View>
      ) : null}
      {/* Of a request that is over, the error is the new one's (AskForm). */}
      {running ? <FormError errors={formErrorsOf(change.error)} /> : null}
      {running || state === "moved" ? (
        <Section title={t("request.times")} testID="match-move-times">
          {open ? (
            <Row>
              <Muted testID="match-move-rules">{t("rules")}</Muted>
            </Row>
          ) : null}
          {move.times.map((x, i) => (
            <Row key={x.id} last={i === move.times.length - 1} testID={`match-move-time-${x.id}`}>
              <Body style={{ fontWeight: "600" }}>{time(x)}</Body>
              {x.id === move.chosenTimeId ? (
                <Body>{t("request.chosen")}</Body>
              ) : open && x.agreed ? (
                <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>
                  {t("request.agreed")}
                </Body>
              ) : null}
              {asked.map((team) => (
                <TeamSaid key={team.id} team={team} timeId={x.id} />
              ))}
              {open ? <InTheWayList items={x.inTheWay} timeZone={move.timeZone} /> : null}
              {open && x.agreed ? (
                <Button
                  label={t("choose.yes")}
                  accessibilityLabel={t("choose.button", { time: time(x) })}
                  disabled={busy}
                  onPress={() => choose(x.id, time(x))}
                  testID={`match-move-choose-${x.id}`}
                />
              ) : null}
            </Row>
          ))}
        </Section>
      ) : null}
      {open && everybodyHas && !move.times.some((x) => x.agreed) ? (
        <Body testID="match-move-none">{t("request.none")}</Body>
      ) : null}
      {running ? (
        <Section title={t("request.teams")} testID="match-move-asked-teams">
          {move.teams.map((team, i) => (
            <Row
              key={team.id}
              last={i === move.teams.length - 1}
              testID={`match-move-team-${team.id}`}
            >
              <AskedTeam
                team={team}
                move={move}
                open={open}
                last={asked.length === 1}
                busy={busy}
                change={change}
                onLinks={onLinks}
              />
            </Row>
          ))}
        </Section>
      ) : null}
      <View style={{ gap: theme.space(1) }}>
        <Muted>{t("request.why", { reason: t(`reasons.${move.reason}`) })}</Muted>
        {move.askedBy ? (
          <>
            <Muted>{t("request.askedBy")}</Muted>
            <PersonName person={move.askedBy} />
          </>
        ) : null}
        {open ? (
          <Words key={move.id} move={move} busy={busy} change={change} />
        ) : running && move.words ? (
          <>
            <Muted>{t("request.words")}</Muted>
            <Body>{move.words}</Body>
          </>
        ) : null}
      </View>
      {running ? (
        <Button
          kind="danger"
          label={t("request.withdraw")}
          disabled={busy}
          onPress={() =>
            ask(
              t("request.withdraw"),
              state === "applying" && status.applyIn
                ? t("request.withdrawApplying", { name: status.applyIn.name })
                : t("request.withdrawSure"),
              t("request.withdraw"),
              () =>
                change.mutate(
                  { kind: "withdraw", moveId: move.id },
                  { onSuccess: () => say(t("state.withdrawn")) },
                ),
              true,
            )
          }
          testID="match-move-withdraw"
        />
      ) : null}
    </View>
  );
}

/** What a team says about a time. */
function TeamSaid({ team, timeId }: { team: MatchMoveTeam; timeId: string }) {
  const t = useTranslations("appMatchMoves.request");
  const can = team.answers.find((a) => a.timeId === timeId)?.can ?? null;
  const answer = t(can === null ? "waiting" : can ? "can" : "cannot", { team: team.name });
  return (
    <Said
      can={can}
      text={can !== null && !team.counts ? t("unconfirmed", { answer }) : answer}
      testID={`match-move-said-${team.id}-${timeId}`}
    />
  );
}

function AskedTeam({
  team,
  move,
  open,
  last,
  busy,
  change,
  onLinks,
}: {
  team: MatchMoveTeam;
  move: MatchMove;
  open: boolean;
  /** The only one that is asked: the request is taken back instead. */
  last: boolean;
  busy: boolean;
  change: Change;
  onLinks: (links: NewLink[]) => void;
}) {
  const t = useTranslations("appMatchMoves");
  const ask = useAsk();
  const time = useMoveTime(move.timeZone);
  const { answeredAt, answeredBy } = team;
  const ids = { moveId: move.id, askId: team.id };
  // Nothing says why somebody has no name.
  const who = answeredBy
    ? [answeredBy.name, answeredBy.role].filter(Boolean).join(", ")
    : t("leader");
  const makeLink = () =>
    change.mutate({ kind: "newLink", ...ids }, { onSuccess: (after) => onLinks(linksOf(after)) });
  return (
    <>
      <Body style={{ fontWeight: "600" }}>{team.name}</Body>
      {team.club ? <Muted>{team.club}</Muted> : null}
      {team.kind === "link" ? <Muted>{t("request.byLink")}</Muted> : null}
      {team.removed ? (
        <Muted>{t("request.removed")}</Muted>
      ) : (
        <>
          {team.gone ? <Body>{t("request.gone")}</Body> : null}
          <Body>
            {answeredAt
              ? t("request.answered", { who, time: time({ startsAt: answeredAt }) })
              : t("request.notAnswered")}
          </Body>
          {open && team.kind === "link" && answeredAt && !team.counts ? (
            <>
              <Body>{t("request.whoIsIt")}</Body>
              <Button
                label={t("request.confirmShort")}
                accessibilityLabel={t("request.confirm", { name: who })}
                disabled={busy}
                onPress={() =>
                  change.mutate(
                    { kind: "confirm", ...ids, answeredAt },
                    { onSuccess: () => say(t("request.confirmed")) },
                  )
                }
                testID={`match-move-confirm-${team.id}`}
              />
            </>
          ) : null}
          {open && team.kind === "link" ? (
            <Button
              kind="secondary"
              label={t("request.newLink", { team: team.name })}
              disabled={busy}
              onPress={() =>
                ask(
                  t("request.newLink", { team: team.name }),
                  t("request.newLinkSure"),
                  t("request.newLinkYes"),
                  makeLink,
                )
              }
              testID={`match-move-new-link-${team.id}`}
            />
          ) : null}
          {open && !last ? (
            <Button
              kind="secondary"
              label={t("request.remove", { team: team.name })}
              disabled={busy}
              onPress={() =>
                ask(
                  t("request.remove", { team: team.name }),
                  t("request.removeSure"),
                  t("request.removeYes"),
                  () => change.mutate({ kind: "removeTeam", ...ids }),
                  true,
                )
              }
              testID={`match-move-remove-team-${team.id}`}
            />
          ) : null}
        </>
      )}
    </>
  );
}

/** The leader's own words: changed, or taken away by leaving the field empty. */
function Words({ move, busy, change }: { move: MatchMove; busy: boolean; change: Change }) {
  const t = useTranslations("appMatchMoves");
  const cancel = useTranslations("mobile")("cancelAction");
  const {
    draft,
    change: write,
    clear,
  } = useMatchMoveDraft<WordsDraft>(`words:${move.id}`, { words: null }, move.expiresAt);
  if (draft.words === null) {
    return (
      <>
        {move.words ? (
          <>
            <Muted>{t("request.words")}</Muted>
            <Body testID="match-move-own-words">{move.words}</Body>
          </>
        ) : null}
        <LinkButton
          label={t(move.words ? "request.changeWords" : "request.addWords")}
          onPress={() => write({ words: move.words ?? "" })}
          testID="match-move-change-words"
        />
      </>
    );
  }
  const words = draft.words.trim() || null;
  return (
    <>
      <DraftTextField
        label={t("ask.words")}
        hint={t("ask.wordsHint", { max: MATCH_MOVE_LIMITS.words })}
        name="match-move-words"
        multiline
        maxLength={MATCH_MOVE_LIMITS.words}
        value={draft.words}
        onChange={(text) => write({ words: text })}
      />
      <Button
        label={t("request.saveWords")}
        disabled={busy}
        onPress={() =>
          change.mutate({ kind: "words", moveId: move.id, words }, { onSuccess: clear })
        }
        testID="match-move-save-words"
      />
      <LinkButton label={cancel} onPress={clear} testID="match-move-keep-words" />
    </>
  );
}
