// SPDX-License-Identifier: AGPL-3.0-only
// "Film" on a training or a match (P4.1 part A): the films, "Filma", and for
// leaders what is missing before the team may film. Everybody else reads only
// that it cannot be filmed, whatever the reason.
import { router, Stack } from "expo-router";
import { Linking } from "react-native";
import { useTranslations } from "use-intl";

import { useFilms } from "../../../api/films.ts";
import { useActivity } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FilmCapture, WaitingFilms } from "../../../components/film-capture.tsx";
import { FilmAsk, FilmCard, FilmCheck, isFull } from "../../../components/films.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, LinkButton, Loading, Muted, Screen } from "../../../components/ui.tsx";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function FilmsScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Films activityId={activityId} />;
}

function Films({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const activity = useActivity(activityId);
  const films = useFilms(activityId);
  const title = <Stack.Screen options={{ title: t("film.title") }} />;
  const error =
    films.isError && !films.data ? films : activity.isError && !activity.data ? activity : null;
  if (error) {
    return (
      <Screen>
        {title}
        {/* What waits on the phone is there without coverage too. */}
        <WaitingFilms activityId={activityId} />
        <ErrorView error={error.error} onRetry={() => void error.refetch()} />
      </Screen>
    );
  }
  if (!films.data || !activity.data) {
    return (
      <>
        {title}
        <Loading label={t("common.loading")} />
      </>
    );
  }
  const { data } = films;
  const { kind } = data;
  const leads = data.check !== null;
  const mayFilm = data.canFilm === true && data.windowOpen && !isFull(data);
  return (
    <Screen
      refreshing={films.isRefetching}
      onRefresh={() => void films.refetch()}
      testID="films-screen"
    >
      {title}
      <DataAge updatedAt={films.dataUpdatedAt} />
      <Body style={{ fontWeight: "600" }}>{activity.data.title}</Body>
      <Muted>{t("film.intro")}</Muted>
      <Muted>{t("film.childNote")}</Muted>
      {mayFilm ? <FilmCapture activityId={activityId} /> : null}
      {data.canFilm === true && !data.windowOpen ? (
        <Body testID="films-closed">{t("film.closed", { kind })}</Body>
      ) : null}
      {data.canFilm === false && !leads ? (
        <Body testID="films-cannot">{t("film.cannot", { kind })}</Body>
      ) : null}
      <WaitingFilms activityId={activityId} />
      {data.items.length === 0 ? <Muted testID="films-none">{t("film.none")}</Muted> : null}
      {data.items.map((film, i) => (
        <FilmCard
          key={film.id}
          film={film}
          name={t("film.name", { number: i + 1 })}
          activityId={activityId}
          groupId={activity.data.groups[0]?.id ?? null}
          learningAge={data.check?.learningAge ?? 0}
        />
      ))}
      <FilmCheck films={data} activity={activity.data} />
      {leads && kind === "match" && data.on ? (
        <FilmAsk films={data} activity={activity.data} />
      ) : null}
      {leads ? (
        <LinkButton
          label={t("film.app.webFor")}
          onPress={() => void Linking.openURL(webUrl(`/activities/${activityId}/films`))}
        />
      ) : null}
      <LinkButton
        label={t("film.own.link")}
        onPress={() => router.push("/settings/film")}
        testID="films-own"
      />
    </Screen>
  );
}
