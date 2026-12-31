// SPDX-License-Identifier: AGPL-3.0-only
// Asking other teams for another time for a match (P3.42 part D): one to five
// times with what is in the way in one's own calendar beside each, why, and
// whom one asks. What is filled in stays on the phone until it has been sent.
import { ApiError } from "@laganda/api-client";
import {
  localDate,
  localTime,
  MATCH_MOVE_LIMITS,
  MATCH_MOVE_REASONS,
  type MatchMoveStatus,
  zonedTime,
} from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type AskDraft,
  type useChangeMatchMove,
  useMatchMoveDraft,
  useTeamsToAsk,
  useTimeCheck,
} from "../api/match-moves.ts";
import { useTheme } from "../theme.ts";
import {
  Choice,
  DateTimeField,
  DraftTextField,
  FormError,
  formErrorsOf,
  TextField,
  useOnline,
} from "./form.tsx";
import { InTheWayList, Problem } from "./match-moves.tsx";
import { useSettled } from "./place-check.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

export interface MovedMatch {
  id: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
}

type TimeProblem = "past" | "same" | "twice" | "noSuchTime";
interface Proposed {
  startsAt: string | null;
  problem: TimeProblem | null;
}

/** The times as they are sent, and what is wrong with one that is filled in. */
export function proposedTimes(
  times: AskDraft["times"],
  match: Pick<MovedMatch, "startsAt" | "timeZone">,
  now = Date.now(),
): Proposed[] {
  const seen = new Set<string>();
  return times.map(({ date, time }) => {
    if (!date || !time) return { startsAt: null, problem: null };
    const at = zonedTime(date, time, match.timeZone);
    const wrong = (problem: TimeProblem) => ({ startsAt: null, problem });
    if (!at) return wrong("noSuchTime");
    const startsAt = at.toISOString();
    if (at.getTime() <= now) return wrong("past");
    if (at.getTime() === Date.parse(match.startsAt)) return wrong("same");
    if (seen.has(startsAt)) return wrong("twice");
    seen.add(startsAt);
    return { startsAt, problem: null };
  });
}

export function AskForm({
  match,
  applyIn,
  change,
  onSent,
}: {
  match: MovedMatch;
  applyIn: MatchMoveStatus["applyIn"];
  change: ReturnType<typeof useChangeMatchMove>;
  /** With the links that were made, which are shown only now. */
  onSent: (status: MatchMoveStatus) => void;
}) {
  const t = useTranslations("appMatchMoves");
  const theme = useTheme();
  const online = useOnline();
  // A new proposal begins at the match's own time of day: most often only the day is another.
  const newTime = (id: number) => ({
    id,
    date: "",
    time: localTime(new Date(match.startsAt), match.timeZone),
  });
  const {
    draft,
    change: write,
    clear,
  } = useMatchMoveDraft<AskDraft>(
    `ask:${match.id}`,
    { times: [newTime(1)], reason: "", words: "", teams: [], links: [] },
    match.startsAt,
  );
  const proposed = proposedTimes(draft.times, match);
  const count = draft.teams.length + draft.links.length;
  const full = count >= MATCH_MOVE_LIMITS.teams;
  const ready =
    proposed.every((p) => p.startsAt !== null) && draft.reason !== "" && count > 0 && count <= 5;
  const setTime = (id: number, to: Partial<AskDraft["times"][number]>) =>
    write({ times: draft.times.map((x) => (x.id === id ? { ...x, ...to } : x)) });
  const submit = () => {
    if (draft.reason === "") return;
    change.mutate(
      {
        kind: "ask",
        body: {
          times: proposed.flatMap(({ startsAt }) => (startsAt ? [{ startsAt }] : [])),
          reason: draft.reason,
          words: draft.words.trim() || null,
          teams: draft.teams.map(({ clubId, groupId }) => ({ clubId, groupId })),
          links: draft.links.map((name) => ({ name })),
        },
      },
      {
        onSuccess: (status) => {
          clear();
          onSent(status);
        },
      },
    );
  };
  // One answer whatever the cause: a team that is gone, or that cannot be found any more.
  const teamGone = change.error instanceof ApiError && change.error.status === 404;
  return (
    <View style={{ gap: theme.layout.sections }} testID="match-move-form">
      <Muted>{t("ask.intro")}</Muted>
      {applyIn ? (
        <Body testID="match-move-apply-in">{t("ask.applyIn", { name: applyIn.name })}</Body>
      ) : null}
      <Section title={t("ask.times")}>
        <Row>
          <Muted>{t("ask.timesHint")}</Muted>
        </Row>
        {draft.times.map((x, i) => (
          <Row key={x.id} last={i === draft.times.length - 1} testID={`match-move-time-${i + 1}`}>
            <DateTimeField
              label={t("ask.day", { n: i + 1 })}
              mode="date"
              name={`match-move-day-${i + 1}`}
              value={x.date}
              onChange={(date) => setTime(x.id, { date })}
            />
            <DateTimeField
              label={t("ask.start", { n: i + 1 })}
              mode="time"
              name={`match-move-start-${i + 1}`}
              value={x.time}
              date={x.date || localDate(new Date(match.startsAt), match.timeZone)}
              onChange={(time) => setTime(x.id, { time })}
            />
            <TimeLooked match={match} proposed={proposed[i]!} online={online} />
            {draft.times.length > 1 ? (
              <LinkButton
                label={t("ask.removeTime", { n: i + 1 })}
                onPress={() => write({ times: draft.times.filter((y) => y.id !== x.id) })}
                testID={`match-move-remove-time-${i + 1}`}
              />
            ) : null}
          </Row>
        ))}
      </Section>
      {draft.times.length < MATCH_MOVE_LIMITS.times ? (
        <Button
          kind="secondary"
          label={t("ask.addTime")}
          onPress={() =>
            write({
              times: [...draft.times, newTime(Math.max(...draft.times.map((x) => x.id)) + 1)],
            })
          }
          testID="match-move-add-time"
        />
      ) : null}
      <Choice
        label={t("ask.reason")}
        name="match-move-reason"
        value={draft.reason}
        options={MATCH_MOVE_REASONS.map((r) => ({ value: r, label: t(`reasons.${r}`) }))}
        onChange={(reason) => write({ reason })}
      />
      <DraftTextField
        label={t("ask.words")}
        hint={t("ask.wordsHint", { max: MATCH_MOVE_LIMITS.words })}
        name="match-move-words"
        multiline
        maxLength={MATCH_MOVE_LIMITS.words}
        value={draft.words}
        onChange={(words) => write({ words })}
      />
      <Section title={t("ask.teams")} testID="match-move-teams">
        <Row last={count === 0}>
          <Muted>{t("ask.teamsHint")}</Muted>
        </Row>
        {draft.teams.map((team, i) => (
          <Row key={team.groupId} last={i === count - 1}>
            <Body style={{ fontWeight: "600" }}>{team.team}</Body>
            <Muted>{team.club}</Muted>
            <LinkButton
              label={t("ask.remove", { team: team.team })}
              onPress={() => write({ teams: draft.teams.filter((x) => x !== team) })}
              testID={`match-move-remove-${team.groupId}`}
            />
          </Row>
        ))}
        {draft.links.map((name, i) => (
          <Row key={name} last={draft.teams.length + i === count - 1}>
            <Body style={{ fontWeight: "600" }}>{name}</Body>
            <Muted>{t("ask.byLink")}</Muted>
            <LinkButton
              label={t("ask.remove", { team: name })}
              onPress={() => write({ links: draft.links.filter((x) => x !== name) })}
              testID={`match-move-remove-link-${i + 1}`}
            />
          </Row>
        ))}
      </Section>
      {full ? (
        <Muted testID="match-move-full">{t("ask.full")}</Muted>
      ) : (
        <AddTeam activityId={match.id} online={online} draft={draft} write={write} />
      )}
      {teamGone ? (
        <Problem testID="match-move-team-gone">{t("ask.teamGone")}</Problem>
      ) : (
        <FormError errors={formErrorsOf(change.error)} />
      )}
      {ready ? null : <Muted testID="match-move-missing">{t("ask.missing")}</Muted>}
      <Button
        label={t("ask.send")}
        disabled={!online || !ready}
        busy={change.isPending}
        onPress={submit}
        testID="match-move-send"
      />
    </View>
  );
}

/** Beside a time: why it cannot be proposed, or what the team has then. */
function TimeLooked({
  match,
  proposed,
  online,
}: {
  match: MovedMatch;
  proposed: Proposed;
  online: boolean;
}) {
  const t = useTranslations("appMatchMoves");
  // The wheels of an iPhone pass many times on their way.
  const startsAt = useSettled(proposed.startsAt, 400);
  const settled = startsAt === proposed.startsAt;
  const check = useTimeCheck(match.id, startsAt, online && settled);
  if (proposed.problem) return <Problem>{t(`ask.${proposed.problem}`)}</Problem>;
  if (!proposed.startsAt) return null;
  if (settled && check.data) return <InTheWayList items={check.data} timeZone={match.timeZone} />;
  if (!online) return <Muted>{t("inTheWay.later")}</Muted>;
  if (settled && check.isError) return <FormError errors={formErrorsOf(check.error)} />;
  return <Muted>{t("inTheWay.checking")}</Muted>;
}

/** A team of a club that others can find, or one that gets a link. */
function AddTeam({
  activityId,
  online,
  draft,
  write,
}: {
  activityId: string;
  online: boolean;
  draft: AskDraft;
  write: (to: Partial<AskDraft>) => void;
}) {
  const t = useTranslations("appMatchMoves.ask");
  const theme = useTheme();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const hits = useTeamsToAsk(activityId, online ? q : "");
  const asked = new Set(draft.teams.map((x) => x.groupId));
  const offered = (hits.data?.items ?? []).filter((hit) => !asked.has(hit.groupId));
  const link = name.trim();
  return (
    <View style={{ gap: theme.space(2) }}>
      <TextField
        label={t("search")}
        name="match-move-search"
        value={search}
        onChange={setSearch}
        maxLength={80}
      />
      <Button
        kind="secondary"
        label={t("searchButton")}
        disabled={!online || search.trim().length < 2}
        busy={hits.isFetching}
        onPress={() => setQ(search.trim())}
        testID="match-move-search"
      />
      <FormError errors={formErrorsOf(hits.error)} />
      {hits.data?.items.length === 0 ? <Body>{t("noHits")}</Body> : null}
      {offered.map((hit) => (
        <LinkButton
          key={hit.groupId}
          label={t("add", { team: hit.team, club: hit.club })}
          onPress={() => {
            write({ teams: [...draft.teams, hit] });
            setSearch("");
            setQ("");
          }}
          testID={`match-move-add-${hit.groupId}`}
        />
      ))}
      <TextField
        label={t("linkName")}
        hint={t("linkHint")}
        name="match-move-link-name"
        value={name}
        onChange={setName}
        maxLength={80}
      />
      <Button
        kind="secondary"
        label={t("addLink")}
        disabled={!link || draft.links.includes(link)}
        onPress={() => {
          write({ links: [...draft.links, link] });
          setName("");
        }}
        testID="match-move-add-link"
      />
    </View>
  );
}
