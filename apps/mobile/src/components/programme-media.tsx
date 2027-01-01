// SPDX-License-Identifier: AGPL-3.0-only
// A picture or a film of a training programme in the app (P3.38): shown from
// the phone, also while it waits to be sent. A film never starts by itself.
// Without Wi-Fi its size is said before it is fetched; after that it is there
// without coverage. And adding one: who is in it is asked first (ADR 0100,
// decision 3), then the camera or what is in the phone.
import {
  FILM_CONTENT_TYPES,
  type ProgrammeExercise,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_SHOWS,
  type TrainingMedia,
  type TrainingMediaKind,
  type TrainingMediaShows,
} from "@laganda/shared";
import { useNetInfo } from "@react-native-community/netinfo";
import { useEvent } from "expo";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useVideoPlayer, VideoView } from "expo-video";
import { createContext, useContext, useState } from "react";
import { Alert, Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { isFreeNetwork } from "../api/films-outbox.ts";
import {
  type FreshMedia,
  type MadeMedia,
  useFetchFilm,
  useMediaFile,
  useMediaQueue,
  useProgrammeMedia,
} from "../api/training-programmes.ts";
import { dropCaptured } from "../cache/films.ts";
import { useTheme } from "../theme.ts";
import { Choice, SwitchField, useFieldMessage, useOnline } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Section } from "./ui.tsx";

type MediaRef = ProgrammeExercise["media"][number];
/**
 * What a friend gives and that is not added (P3.38 part C) is only looked at:
 * its pictures and films come from the network and are not written to the phone.
 */
export const NotOnPhone = createContext(false);

const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / 1_000_000));

/** One of an exercise's pictures or films. */
export function ProgrammeMedia({
  media: { mediaId, alt },
  known,
  fresh,
}: {
  media: MediaRef;
  /** What the server said of it with the programme. */
  known: TrainingMedia | undefined;
  /** Somebody else's, in a programme that a leader gave: where its addresses come from. */
  fresh?: FreshMedia | undefined;
}) {
  const t = useTranslations("trainingProgrammes");
  const theme = useTheme();
  const given = useTranslations("givenProgrammes");
  const kept = useMediaFile();
  const notOnPhone = useContext(NotOnPhone);
  const { local, localUri, media, gone } = useProgrammeMedia(mediaId, known, fresh !== undefined);
  const kind = local?.kind ?? media?.kind;
  const file = (part: "picture" | "still" | "film") => {
    if (!notOnPhone) return kept(mediaId, part);
    const urls = media?.state === "ready" ? media.urls : null;
    // A film's address is asked for when it is played.
    return (
      (part === "still" ? urls?.small : part === "picture" ? (urls?.large ?? urls?.small) : null) ??
      null
    );
  };
  const ratio =
    media?.width && media.height ? { aspectRatio: media.width / media.height } : { height: 220 };
  const picture = (uri: string) => (
    <Image
      source={{ uri }}
      contentFit="contain"
      cachePolicy="none"
      accessible
      accessibilityRole="image"
      accessibilityLabel={alt || t("app.picture")}
      accessibilityIgnoresInvertColors
      style={{ width: "100%", borderRadius: 8, ...ratio }}
      testID="programme-picture"
    />
  );
  const state =
    gone || (!local && media?.state === "refused")
      ? t(gone ? "media.gone" : "media.refused")
      : !local && (media?.state === "uploading" || media?.state === "processing")
        ? t("media.processing")
        : null;
  if (gone || media?.state === "refused") {
    return <Muted testID="programme-media-state">{state}</Muted>;
  }
  // Somebody else's says no more than that it is on its way (part B).
  if (fresh && !local && state) {
    return (
      <Muted testID="programme-media-state">
        {given(kind === "film" ? "preparing.film" : "preparing.picture")}
      </Muted>
    );
  }
  if (kind === "film") {
    return (
      <View style={{ gap: theme.space(2) }}>
        <Film
          id={mediaId}
          name={alt}
          uri={localUri ?? file("film")}
          still={file("still")}
          size={media?.size ?? null}
          ready={Boolean(local) || media?.state === "ready"}
          fresh={fresh}
        />
        {state ? <Muted testID="programme-media-state">{state}</Muted> : null}
        {local ? <Waiting media={local} /> : null}
      </View>
    );
  }
  const uri = localUri ?? file("picture");
  return (
    <View style={{ gap: theme.space(1) }}>
      {uri ? picture(uri) : null}
      {uri && alt ? <Muted>{alt}</Muted> : null}
      {uri || state ? null : (
        <Muted testID="programme-picture-later">
          {[alt, t("app.pictureLater")].filter(Boolean).join(". ")}
        </Muted>
      )}
      {state ? <Muted testID="programme-media-state">{state}</Muted> : null}
      {local ? <Waiting media={local} /> : null}
    </View>
  );
}

/** What waits on this phone, and why. */
function Waiting({ media }: { media: NonNullable<ReturnType<typeof useProgrammeMedia>["local"]> }) {
  const t = useTranslations();
  const online = useOnline();
  const free = isFreeNetwork(useNetInfo());
  const message = useFieldMessage();
  const queue = useMediaQueue();
  if (media.refused) {
    return (
      <>
        <Muted testID="programme-media-refused">
          {t("film.app.waiting.refused", { why: message(media.refused) })}
        </Muted>
        <LinkButton
          label={t("common.retry")}
          onPress={() => queue.again(media.id)}
          testID="programme-media-again"
        />
      </>
    );
  }
  const wifi = media.kind === "film" && !free && !media.mobile;
  return (
    <>
      <Muted testID="programme-media-waiting">
        {t(
          !online
            ? "film.app.waiting.network"
            : wifi
              ? "film.app.waiting.wifi"
              : "trainingProgrammes.app.sending",
        )}
      </Muted>
      {wifi ? (
        <>
          <LinkButton
            label={t("film.app.waiting.mobile")}
            onPress={() => queue.allowMobile(media.id)}
            testID="programme-media-mobile"
          />
          <Muted>{t("film.app.waiting.mobileHint", { size: megabytes(media.size) })}</Muted>
        </>
      ) : null}
    </>
  );
}

function Film({
  id,
  name,
  uri,
  still,
  size,
  ready,
  fresh,
}: {
  id: string;
  name: string;
  /** The film on this phone, when it is here. */
  uri: string | null;
  still: string | null;
  size: number | null;
  ready: boolean;
  fresh: FreshMedia | undefined;
}) {
  const t = useTranslations("trainingProgrammes");
  const common = useTranslations("mobile");
  const film = useTranslations("film");
  const online = useOnline();
  const free = isFreeNetwork(useNetInfo());
  const streamed = useContext(NotOnPhone);
  const fetch = useFetchFilm(fresh, streamed);
  const friends = useTranslations("appFriendProgrammes.film");
  const [playing, setPlaying] = useState<string | null>(null);
  const get = () => fetch.mutate(id, { onSuccess: setPlaying });
  const play = () => {
    if (uri) return setPlaying(uri);
    if (free) return get();
    const [title, text, yes] = streamed
      ? [
          friends("title"),
          size === null ? friends("noSize") : friends("text", { size: megabytes(size) }),
          t("media.play"),
        ]
      : [
          t("app.filmFetch.title"),
          size === null
            ? t("app.filmFetch.noSize")
            : t("app.filmFetch.text", { size: megabytes(size) }),
          t("app.filmFetch.confirm"),
        ];
    Alert.alert(title, text, [
      { text: common("cancelAction"), style: "cancel" },
      { text: yes, onPress: get },
    ]);
  };
  if (playing)
    return (
      <Playing
        uri={playing}
        name={name || t("app.film")}
        // Its address works for minutes.
        onAgain={streamed ? get : null}
      />
    );
  return (
    <>
      {still ? (
        <Image
          source={{ uri: still }}
          contentFit="contain"
          cachePolicy="none"
          accessible={false}
          accessibilityIgnoresInvertColors
          style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 8, backgroundColor: "#000" }}
          testID="programme-still"
        />
      ) : null}
      {name ? <Muted>{name}</Muted> : null}
      {ready ? (
        <Button
          kind="secondary"
          label={fetch.isPending ? t("app.filmFetch.fetching") : t("media.play")}
          accessibilityLabel={name ? `${t("media.play")}: ${name}` : t("media.play")}
          busy={fetch.isPending}
          disabled={!uri && !online}
          onPress={play}
          testID="programme-film-play"
        />
      ) : null}
      {ready && !uri && !online ? <Muted>{t("app.filmFetch.offline")}</Muted> : null}
      {fetch.isError ? <Body>{film("watchFailed")}</Body> : null}
    </>
  );
}

/** From the phone's own file, which needs no network; or as it comes (NotOnPhone). */
function Playing({
  uri,
  name,
  onAgain,
}: {
  uri: string;
  name: string;
  onAgain: (() => void) | null;
}) {
  const common = useTranslations("common");
  const film = useTranslations("film");
  const player = useVideoPlayer(uri, (p) => {
    p.allowsExternalPlayback = false;
    p.play();
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  return (
    <>
      <VideoView
        player={player}
        accessibilityLabel={name}
        contentFit="contain"
        allowsPictureInPicture={false}
        style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 8 }}
        testID="programme-film"
      />
      {status === "error" ? (
        <>
          <Body>{film("watchFailed")}</Body>
          {onAgain ? (
            <LinkButton label={common("retry")} onPress={onAgain} testID="programme-film-again" />
          ) : null}
        </>
      ) : null}
    </>
  );
}

// --- Adding one --------------------------------------------------------------------------------

const PICTURE: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
  exif: false,
};
/** 720p in H.264 where the system lets an app say so (iOS); Android's camera decides itself. */
const FILM: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["videos"],
  videoMaxDuration: TRAINING_MEDIA_LIMITS.filmSeconds,
  videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  quality: 1,
  exif: false,
};

/** Null: not a film that can be used. */
function filmType(asset: Pick<ImagePicker.ImagePickerAsset, "mimeType" | "uri">): string | null {
  const given = asset.mimeType?.toLowerCase();
  if (given) return (FILM_CONTENT_TYPES as readonly string[]).includes(given) ? given : null;
  if (/\.mov$/i.test(asset.uri)) return "video/quicktime";
  return /\.(mp4|m4v)$/i.test(asset.uri) ? "video/mp4" : null;
}

export function AddProgrammeMedia({
  kinds,
  forChild,
  given = false,
  onAdd,
}: {
  /** What there is room for. */
  kinds: readonly TrainingMediaKind[];
  /** A guardian writes it for a child. */
  forChild: boolean;
  /** A leader shows it to others (part B): said before each. */
  given?: boolean;
  onAdd: (made: MadeMedia) => Promise<void>;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [kind, setKind] = useState<TrainingMediaKind | null>(null);
  const [shows, setShows] = useState<TrainingMediaShows | "">("");
  const [keepSound, setKeepSound] = useState(false);
  const [busy, setBusy] = useState(false);
  const open = (next: TrainingMediaKind | null) => {
    setKind(next);
    // Asked anew before each.
    setShows("");
    setKeepSound(false);
  };
  const pick = async (camera: boolean) => {
    if (!kind || shows === "") return;
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      Alert.alert(t("pictures.cameraDenied"), undefined, [
        { text: t("mobile.cancelAction"), style: "cancel" },
        { text: t("film.app.openSettings"), onPress: () => void Linking.openSettings() },
      ]);
      return;
    }
    setBusy(true);
    let uri: string | null = null;
    try {
      const options = kind === "film" ? FILM : PICTURE;
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      const asset = result.canceled ? null : result.assets[0];
      if (!asset) return;
      ({ uri } = asset);
      const type = kind === "film" ? filmType(asset) : "image/jpeg";
      // A second for the rounding of the phone's clock.
      const long = (asset.duration ?? 0) / 1000 > TRAINING_MEDIA_LIMITS.filmSeconds + 1;
      const wrong =
        kind === "picture"
          ? null
          : type === null
            ? "film.state.refused"
            : long
              ? "trainingProgrammes.app.tooLong"
              : (asset.fileSize ?? 0) > TRAINING_MEDIA_LIMITS.filmUploadBytes
                ? "film.app.tooBig"
                : null;
      if (wrong || type === null) {
        dropCaptured(uri);
        Alert.alert(t(wrong ?? "film.state.refused"));
        return;
      }
      const { width, height } = asset;
      await onAdd({ kind, uri, contentType: type, width, height, shows, keepSound });
      open(null);
    } catch {
      if (uri) dropCaptured(uri);
      Alert.alert(t(kind === "film" ? "film.app.failed" : "joinErrors.failed"));
    } finally {
      setBusy(false);
    }
  };
  if (!kind) {
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {kinds.map((k) => (
          <Button
            key={k}
            kind="secondary"
            label={t(
              k === "film"
                ? "trainingProgrammes.media.addFilm"
                : "trainingProgrammes.media.addPicture",
            )}
            onPress={() => open(k)}
            testID={`programme-add-${k}`}
          />
        ))}
      </View>
    );
  }
  return (
    <Section title={t("trainingProgrammes.media.whoTitle")} testID="programme-media-who">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        {given ? (
          <Body style={{ fontWeight: "600" }} testID="given-media-rule">
            {t("givenProgrammes.leader.mediaRule")}
          </Body>
        ) : null}
        <Body>{t("trainingProgrammes.media.rule")}</Body>
        <Choice<TrainingMediaShows | "">
          label={t("trainingProgrammes.media.whoTitle")}
          name="programme-shows"
          value={shows}
          onChange={setShows}
          options={TRAINING_MEDIA_SHOWS.map((s) => ({
            value: s,
            label: t(`trainingProgrammes.media.who.${s === "self" && forChild ? "child" : s}`),
          }))}
        />
        {given ? <Muted>{t("givenProgrammes.leader.mediaRoom")}</Muted> : null}
        {kind === "film" ? (
          <>
            <Muted>{t("trainingProgrammes.media.filmLimit")}</Muted>
            <SwitchField
              name="programme-sound"
              label={t("trainingProgrammes.media.keepSound")}
              value={keepSound}
              onChange={setKeepSound}
            />
          </>
        ) : null}
        <Button
          label={t(kind === "film" ? "film.app.film" : "pictures.takePhoto")}
          disabled={shows === ""}
          busy={busy}
          onPress={() => void pick(true)}
          testID="programme-media-camera"
        />
        <Button
          kind="secondary"
          label={t(kind === "film" ? "trainingProgrammes.app.filmLibrary" : "pictures.fromLibrary")}
          disabled={shows === "" || busy}
          onPress={() => void pick(false)}
          testID="programme-media-library"
        />
        <LinkButton
          label={t("mobile.cancelAction")}
          onPress={() => open(null)}
          testID="programme-media-cancel"
        />
      </View>
    </Section>
  );
}
