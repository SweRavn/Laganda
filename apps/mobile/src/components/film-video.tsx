// SPDX-License-Identifier: AGPL-3.0-only
// One film (P4.1 part A). It never starts by itself: a tap asks for an
// address that works for minutes, after the day's reminder that the film is
// not to be recorded or passed on. If the address stops working while the film
// is open, a new one is asked for and the film goes on where it was.
import type { FilmList } from "@laganda/shared";
import { useEvent } from "expo";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { useWatchFilm } from "../api/films.ts";
import { appSettings } from "../cache/settings.ts";
import { useTheme } from "../theme.ts";
import { useOnline } from "./form.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, Muted } from "./ui.tsx";

/** An error sooner after the last address than this is not about the address. */
const ASK_AGAIN_MS = 30_000;
const today = () => new Date().toDateString();

export function FilmVideo({
  film,
  name,
}: {
  film: Pick<FilmList["items"][number], "id" | "stillUrl">;
  name: string;
}) {
  const t = useTranslations("film");
  const theme = useTheme();
  const online = useOnline();
  const watch = useWatchFilm();
  const [url, setUrl] = useState<string | null>(null);
  const open = async () => {
    try {
      setUrl((await watch.mutateAsync(film.id)).url);
    } catch {
      // Said below (watch.isError).
    }
  };
  const start = () => {
    if (appSettings.filmTold() === today()) return void open();
    Alert.alert(t("before.title"), t("before.text"), [
      {
        text: t("before.ok"),
        onPress: () => {
          appSettings.setFilmTold(today());
          void open();
        },
      },
    ]);
  };
  return (
    <View style={{ gap: theme.space(2) }}>
      {url ? (
        <Playing
          filmId={film.id}
          url={url}
          name={name}
          askAgain={async () => (await watch.mutateAsync(film.id)).url}
        />
      ) : (
        <>
          {film.stillUrl ? (
            <Image
              source={{ uri: film.stillUrl }}
              // The address changes and the picture is the team's: not kept on the phone.
              cachePolicy="memory"
              contentFit="contain"
              accessibilityIgnoresInvertColors
              style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 8 }}
            />
          ) : null}
          <Button
            label={t(watch.isPending ? "opening" : "watch")}
            accessibilityLabel={`${t("watch")}: ${name}`}
            busy={watch.isPending}
            disabled={!online}
            onPress={start}
            testID="film-watch"
          />
        </>
      )}
      {watch.isError && !url ? <Body>{t("watchFailed")}</Body> : null}
    </View>
  );
}

function Playing({
  filmId,
  url,
  name,
  askAgain,
}: {
  filmId: string;
  url: string;
  name: string;
  askAgain: () => Promise<string>;
}) {
  const t = useTranslations("film");
  const theme = useTheme();
  const askedAt = useRef(Date.now());
  const [failed, setFailed] = useState(false);
  const player = useVideoPlayer(url, (p) => {
    p.allowsExternalPlayback = false;
    p.play();
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  useProtectScreen(true, `film-${filmId}`);
  const again = async () => {
    const at = player.currentTime;
    askedAt.current = Date.now();
    setFailed(false);
    try {
      await player.replaceAsync(await askAgain());
      player.currentTime = at;
      player.play();
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    if (status !== "error") return;
    if (Date.now() - askedAt.current > ASK_AGAIN_MS) void again();
    else setFailed(true);
    // Only a new error asks again.
  }, [status]);
  return (
    <>
      <VideoView
        player={player}
        accessibilityLabel={name}
        contentFit="contain"
        allowsPictureInPicture={false}
        style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 8 }}
        testID="film-video"
      />
      {failed ? (
        <View style={{ gap: theme.space(2) }}>
          <Muted>{t("watchFailed")}</Muted>
          <Button kind="secondary" label={t("tryAgain")} onPress={() => void again()} />
        </View>
      ) : null}
    </>
  );
}
