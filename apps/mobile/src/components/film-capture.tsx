// SPDX-License-Identifier: AGPL-3.0-only
// "Filma" (P4.1 part A): who will see it and where never to film, then the
// phone's own camera, and the films that wait on this phone. Without sound
// unless the person asks for it.
import { FILM_LIMITS, type FilmContentType } from "@laganda/shared";
import { useNetInfo } from "@react-native-community/netinfo";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Alert, Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { useLocalFilms } from "../api/films.ts";
import { isFreeNetwork, type UnsentFilm } from "../api/films-outbox.ts";
import { dropCaptured } from "../cache/films.ts";
import { useTheme } from "../theme.ts";
import { SwitchField, useFieldMessage, useOnline } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** 720p in H.264 where the system lets an app say so (iOS); Android's camera decides itself. */
const CAMERA: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["videos"],
  videoMaxDuration: FILM_LIMITS.seconds,
  videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  quality: 1,
  exif: false,
};

const typeOf = (asset: Pick<ImagePicker.ImagePickerAsset, "mimeType" | "uri">): FilmContentType =>
  asset.mimeType === "video/quicktime" || /\.mov$/i.test(asset.uri)
    ? "video/quicktime"
    : "video/mp4";

export function FilmCapture({ activityId }: { activityId: string }) {
  const t = useTranslations("film.app");
  const common = useTranslations("mobile");
  const theme = useTheme();
  const { add } = useLocalFilms(activityId);
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(false);
  const film = async () => {
    if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      Alert.alert(t("film"), t("noCamera"), [
        { text: common("cancelAction"), style: "cancel" },
        { text: t("openSettings"), onPress: () => void Linking.openSettings() },
      ]);
      return;
    }
    const began = Date.now();
    let uri: string | null = null;
    try {
      const result = await ImagePicker.launchCameraAsync(CAMERA);
      const asset = result.canceled ? null : result.assets[0];
      if (!asset) return;
      ({ uri } = asset);
      const seconds = Math.max(1, Math.round((asset.duration ?? Date.now() - began) / 1000));
      // A camera that does not know of the limit, and a second for its rounding.
      if (asset.duration && seconds > FILM_LIMITS.seconds + 1) {
        dropCaptured(uri);
        Alert.alert(t("tooLong"));
        return;
      }
      if ((asset.fileSize ?? 0) > FILM_LIMITS.bytes) {
        dropCaptured(uri);
        Alert.alert(t("tooBig"));
        return;
      }
      await add({
        uri,
        contentType: typeOf(asset),
        seconds: Math.min(FILM_LIMITS.seconds, seconds),
        sound,
      });
      setOpen(false);
    } catch {
      if (uri) dropCaptured(uri);
      Alert.alert(t("failed"));
    }
  };
  if (!open) {
    return <Button label={t("film")} onPress={() => setOpen(true)} testID="film-open" />;
  }
  return (
    <Section title={t("before.title")} testID="film-before">
      <View style={{ gap: theme.space(2), padding: theme.space(3) }}>
        <Body style={{ fontWeight: "600" }}>{t("before.who")}</Body>
        <Body>{t("before.rooms")}</Body>
        <Body>{t("before.game")}</Body>
        <Body>{t("before.length")}</Body>
        <SwitchField name="film-sound" label={t("sound")} value={sound} onChange={setSound} />
        <Muted>{t("soundHint")}</Muted>
        <Button label={t("start")} onPress={() => void film()} testID="film-start" />
      </View>
    </Section>
  );
}

/** What waits on this phone for the activity. */
export function WaitingFilms({ activityId }: { activityId: string }) {
  const t = useTranslations("film.app.waiting");
  const { films, allowMobile, remove } = useLocalFilms(activityId);
  if (films.length === 0) return null;
  return (
    <Section title={t("title")} testID="films-waiting">
      {films.map((film, i) => (
        <Waiting
          key={film.id}
          film={film}
          last={i === films.length - 1}
          onMobile={() => allowMobile(film.id)}
          onRemove={() => remove(film.id)}
        />
      ))}
      <Muted>{t("hint")}</Muted>
    </Section>
  );
}

function Waiting({
  film,
  last,
  onMobile,
  onRemove,
}: {
  film: UnsentFilm;
  last: boolean;
  onMobile: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("film.app.waiting");
  const online = useOnline();
  const free = isFreeNetwork(useNetInfo());
  const message = useFieldMessage();
  const percent = Math.floor((film.sentBytes / film.size) * 100);
  const state = film.refused
    ? t("refused", { why: message(film.refused) })
    : !online
      ? t("network")
      : film.mobile || free
        ? t("sending", { percent })
        : t("wifi");
  return (
    <Row last={last} testID={`film-waiting-${film.id}`}>
      <Body>{state}</Body>
      {film.refused || film.mobile || free ? null : (
        <>
          <LinkButton label={t("mobile")} onPress={onMobile} testID="film-mobile" />
          <Muted>{t("mobileHint", { size: Math.max(1, Math.round(film.size / 1_000_000)) })}</Muted>
        </>
      )}
      <LinkButton label={t("delete")} onPress={onRemove} testID="film-remove" />
    </Row>
  );
}
