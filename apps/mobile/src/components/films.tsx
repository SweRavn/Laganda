// SPDX-License-Identifier: AGPL-3.0-only
// The films of a training or a match in the app (P4.1 part A): one
// film with what may be done with it, and for leaders what is missing before
// the team may film, with the question to the other club.
import { type Film, FILM_LIMITS, type FilmList, personLabel, refusingNames } from "@laganda/shared";
import { useState } from "react";
import { Alert, Linking, Share, View } from "react-native";
import { useTranslations } from "use-intl";

import { type FilmChange, useAskOpponent, useChangeFilm, useOpponents } from "../api/films.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { FilmVideo } from "./film-video.tsx";
import { FormError, formErrorsOf, SwitchField, TextField, useOnline } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

export interface FilmedActivity {
  id: string;
  clubId: string;
  kind: string;
  startsAt: string;
  timeZone: string;
  groups: readonly { id: string; name: string }[];
}

type Named = Parameters<typeof refusingNames>[0];
/** By name where the leader sees everybody, else how many. */
function Refusing({ people }: { people: Named }) {
  const t = useTranslations("film.look");
  const { names, unnamed } = refusingNames(people);
  return (
    <>
      {names.length > 0 ? <Body>{t("names", { names: names.join(", ") })}</Body> : null}
      {unnamed > 0 ? <Body>{t("unnamed", { count: unnamed })}</Body> : null}
    </>
  );
}

const length = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

export function FilmCard({
  film,
  name,
  activityId,
  groupId,
  learningAge,
}: {
  film: Film;
  name: string;
  activityId: string;
  /** The activity's first group, whose leaders write why they film children. */
  groupId: string | null;
  learningAge: number;
}) {
  const t = useTranslations("film");
  const common = useTranslations("mobile");
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const change = useChangeFilm(activityId);
  // For whom the leader has looked: somebody more, and it is not ticked.
  const [looked, setLooked] = useState<string | null>(null);
  const { look } = film;
  const [about, setAbout] = useState<string | null>(null);
  const run = (to: FilmChange, after?: () => void) =>
    change.mutate(to, after ? { onSuccess: after } : {});
  const takeDown = () =>
    Alert.alert(t("takeDown.open"), t("takeDown.text"), [
      { text: common("cancelAction"), style: "cancel" },
      {
        text: t("takeDown.confirm"),
        style: "destructive",
        onPress: () => run({ kind: "takeDown", filmId: film.id }),
      },
    ]);
  const facts = [
    film.mine ? t("mine") : film.madeBy ? t("madeBy", { name: personLabel(film.madeBy) }) : null,
    t("length", { length: length(film.seconds) }),
    film.hasSound ? t("withSound") : null,
  ].filter(Boolean);
  const busy = !online || change.isPending;
  return (
    <Section title={name} testID={`film-${film.id}`}>
      <View style={{ gap: theme.space(2), padding: theme.space(3) }}>
        <Muted>{facts.join(" · ")}</Muted>
        {film.state === "ready" ? null : (
          <Body testID="film-state">{t(`state.${film.state}`)}</Body>
        )}
        {film.canWatch ? <FilmVideo film={film} name={name} /> : null}
        {look ? (
          <View style={{ gap: theme.space(2) }} testID="film-look">
            <Body style={{ fontWeight: "600" }}>{t("look.title")}</Body>
            {look.opponent ? <Body>{t("look.other")}</Body> : null}
            {look.removalAsked ? <Body>{t("look.removalAsked")}</Body> : null}
            {look.reason ? (
              <>
                <Body>{t("look.reason", { age: learningAge })}</Body>
                {groupId ? <ReasonLink groupId={groupId} /> : null}
              </>
            ) : null}
            {look.refusing.length + look.underAge > 0 ? (
              <>
                <Refusing people={look.refusing} />
                {look.underAge > 0 ? (
                  <Body>{t("look.underAge", { count: look.underAge, age: learningAge })}</Body>
                ) : null}
                <Body>{t("look.text")}</Body>
                <SwitchField
                  name="film-looked"
                  label={t("look.confirm")}
                  value={looked === look.seen}
                  onChange={(on) => setLooked(on ? look.seen : null)}
                />
                <Button
                  kind="secondary"
                  label={t("look.keep")}
                  disabled={busy || looked !== look.seen}
                  onPress={() => run({ kind: "keep", filmId: film.id, seen: look.seen })}
                  testID="film-keep"
                />
              </>
            ) : null}
          </View>
        ) : null}
        <Muted>
          {t("keepUntil", {
            date: format.dateTime(new Date(`${film.keepUntil}T12:00:00Z`), {
              dateStyle: "medium",
              timeZone: "UTC",
            }),
          })}
        </Muted>
        <FormError errors={formErrorsOf(change.error)} />
        {film.canTakeDown ? (
          <Button
            kind="danger"
            label={t("takeDown.open")}
            disabled={busy}
            onPress={takeDown}
            testID="film-take-down"
          />
        ) : null}
        {film.canWatch && !film.mine && about === null ? (
          <LinkButton label={t("report.open")} onPress={() => setAbout("")} testID="film-report" />
        ) : null}
        {about !== null ? (
          <View style={{ gap: theme.space(2) }}>
            <Muted>{t("report.text")}</Muted>
            <TextField
              name="film-report-about"
              label={t("report.about")}
              value={about}
              onChange={setAbout}
              multiline
              maxLength={1000}
            />
            <Button
              kind="secondary"
              label={t("report.send")}
              disabled={busy || about.trim() === ""}
              onPress={() =>
                run({ kind: "report", filmId: film.id, about: about.trim() }, () => setAbout(null))
              }
              testID="film-report-send"
            />
          </View>
        ) : null}
      </View>
    </Section>
  );
}

/** To the web, where the group writes why it films children, its own or the other team's. */
function ReasonLink({ groupId }: { groupId: string }) {
  const t = useTranslations("film.check");
  return (
    <LinkButton
      label={t("toSettings")}
      onPress={() => void Linking.openURL(webUrl(`/groups/${groupId}/film?why=1#film-age`))}
    />
  );
}

/** For leaders: what is missing, one line and one thing to do for each. */
export function FilmCheck({ films, activity }: { films: FilmList; activity: FilmedActivity }) {
  const t = useTranslations("film");
  const { check } = films;
  const group = activity.groups[0];
  if (!check || check.missing.length === 0) return null;
  return (
    <Section title={t("check.title")} testID="film-check">
      {check.missing.map((line, i) => (
        <Row key={line} last={i === check.missing.length - 1} testID={`film-check-${line}`}>
          {line === "people" ? (
            <>
              <Refusing people={check.refusing} />
              <Muted>{t("check.peopleHint")}</Muted>
            </>
          ) : (
            <Body>{t(`check.${line}`, { age: check.learningAge })}</Body>
          )}
          {group && line === "age" ? <ReasonLink groupId={group.id} /> : null}
          {group && (line === "off" || line === "not_allowed") ? (
            <LinkButton
              label={t("check.toSettings")}
              onPress={() => void Linking.openURL(webUrl(`/groups/${group.id}/film`))}
            />
          ) : null}
        </Row>
      ))}
    </Section>
  );
}

/** "Fråga motståndarna": the answer so far, a team in the service, or a link to send. */
export function FilmAsk({ films, activity }: { films: FilmList; activity: FilmedActivity }) {
  const t = useTranslations("film.ask");
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const ask = useAskOpponent(activity.id);
  const { agreement } = films;
  const [again, setAgain] = useState(false);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const hits = useOpponents(activity.id, q);
  const day = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeZone: activity.timeZone });
  const askTeam = (team: { clubId: string; groupId: string }) =>
    ask.mutate({ team }, { onSuccess: () => setAgain(false) });
  const makeLink = () =>
    ask.mutate(
      { team: null },
      {
        onSuccess: ({ link }) => {
          setAgain(false);
          if (!link) return;
          void Share.share({
            message: t("message", {
              team: activity.groups.map((g) => g.name).join(", "),
              date: day(activity.startsAt),
              days: films.keepDays,
              link,
            }),
          }).catch(() => undefined);
        },
      },
    );
  const busy = !online || ask.isPending;
  return (
    <Section title={t("title")} testID="film-ask">
      <View style={{ gap: theme.space(2), padding: theme.space(3) }}>
        {agreement ? (
          <View testID="film-agreement">
            <Body style={{ fontWeight: "600" }}>{t(`state.${agreement.state}`)}</Body>
            <Muted>
              {agreement.askedTeam ? t("askedTeam", agreement.askedTeam) : t("askedLink")}
            </Muted>
            {agreement.answeredBy && agreement.answeredAt ? (
              <Muted>
                {t("answeredBy", { ...agreement.answeredBy, date: day(agreement.answeredAt) })}
              </Muted>
            ) : null}
          </View>
        ) : (
          <Body>{t("text")}</Body>
        )}
        {agreement && !again ? (
          <LinkButton label={t("again")} onPress={() => setAgain(true)} testID="film-ask-again" />
        ) : (
          <>
            <Muted>{t("search")}</Muted>
            <TextField
              name="film-opponent"
              label={t("searchLabel")}
              value={search}
              onChange={setSearch}
              maxLength={80}
            />
            <Button
              kind="secondary"
              label={t("searchButton")}
              disabled={busy || search.trim().length < 2}
              busy={hits.isFetching}
              onPress={() => setQ(search.trim())}
              testID="film-search"
            />
            {hits.data?.items.length === 0 ? <Body>{t("noHits")}</Body> : null}
            {(hits.data?.items ?? []).map((hit, i, all) => (
              <Row key={hit.groupId} last={i === all.length - 1}>
                <Muted>{hit.club}</Muted>
                <Button
                  kind="secondary"
                  label={t("askTeam", { team: hit.team })}
                  disabled={busy}
                  onPress={() => askTeam({ clubId: hit.clubId, groupId: hit.groupId })}
                  testID={`film-ask-${hit.groupId}`}
                />
              </Row>
            ))}
            <Muted>{t("linkHint")}</Muted>
            <Button
              kind="secondary"
              label={t("link")}
              disabled={busy}
              onPress={makeLink}
              testID="film-link"
            />
          </>
        )}
        <FormError errors={formErrorsOf(ask.error ?? hits.error)} />
      </View>
    </Section>
  );
}

/** The most films an activity has. */
export const isFull = (films: FilmList): boolean => films.items.length >= FILM_LIMITS.perActivity;
