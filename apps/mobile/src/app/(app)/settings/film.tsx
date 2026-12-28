// SPDX-License-Identifier: AGPL-3.0-only
// "Ska inte filmas" (P4.1 part A), for me and my children: one tap per club
// that films, no reason asked for, and nobody is told.
import { isFullGuardianshipKind, personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useFilmObjections, useSetFilmObjection } from "../../../api/films.ts";
import { useMe, useMyWards } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function FilmObjectionsScreen() {
  const t = useTranslations();
  const online = useOnline();
  const me = useMe();
  const wards = useMyWards();
  const people = me.data
    ? [
        { id: me.data.personId, name: t("film.own.me") },
        ...(wards.data?.wards ?? [])
          .filter((w) => isFullGuardianshipKind(w.kind))
          .map((w) => ({ id: w.person.id, name: personLabel(w.person) })),
      ]
    : [];
  const lists = useFilmObjections(
    people.map((p) => p.id),
    people.length > 0,
  );
  const set = useSetFilmObjection();
  const title = <Stack.Screen options={{ title: t("film.own.title") }} />;
  const failed = [me, wards, ...lists].find((q) => q.isError && !q.data);
  if (failed) {
    return (
      <Screen>
        {title}
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    );
  }
  if (!me.data || !wards.data || lists.some((l) => !l.data)) {
    return (
      <>
        {title}
        <Loading label={t("common.loading")} />
      </>
    );
  }
  const asked = people
    .map((p, i) => ({ ...p, clubs: lists[i]?.data?.items ?? [] }))
    .filter((p) => p.clubs.length > 0);
  return (
    <Screen testID="film-own-screen">
      {title}
      <Body>{t("film.own.intro")}</Body>
      <Muted>{t("film.own.noReason")}</Muted>
      <FormError errors={formErrorsOf(set.error)} />
      {asked.length === 0 ? <Muted testID="film-own-none">{t("film.own.none")}</Muted> : null}
      {asked.map((person) => (
        <Section key={person.id} title={person.name}>
          {person.clubs.map((club, i) => (
            <Row key={club.clubId} last={i === person.clubs.length - 1}>
              <Choice
                name={`film-own-${person.id}-${club.clubId}`}
                label={club.clubName}
                value={club.objected ? "not" : "may"}
                options={[
                  { value: "may", label: t("film.own.may") },
                  { value: "not", label: t("film.own.not") },
                ]}
                onChange={(value) => {
                  const objected = value === "not";
                  if (!online || !club.canChange || objected === club.objected) return;
                  set.mutate({ personId: person.id, clubId: club.clubId, objected });
                }}
              />
              {club.canChange ? null : <Muted>{t("film.own.cannotChange")}</Muted>}
            </Row>
          ))}
        </Section>
      ))}
    </Screen>
  );
}
