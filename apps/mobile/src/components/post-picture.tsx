// SPDX-License-Identifier: AGPL-3.0-only
// A picture of a post (P3.11 part C, ADR 0077, decision 14): "Vem går att
// känna igen?" with its three answers, the description for those who do not
// see it, and faces to hide. The people are the team's members as the writer
// may see them, never the match's line-up; "Alla som var med" is there only
// for whoever keeps the playing time.
import {
  type PersonSummary,
  PUBLIC_PICTURE_ALT_MAX,
  PUBLIC_RECOGNISABLE,
  type PublicMask,
  type PublicRecognisable,
} from "@laganda/shared";
import { useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { keptPicture } from "../cache/account-cache.ts";
import { useTheme } from "../theme.ts";
import { FaceBoxes } from "./face-boxes.tsx";
import { Choice, DraftTextField, Field } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { CrossedCamera } from "./protected-badge.tsx";
import { Button } from "./ui.tsx";

export interface PictureAnswersValue {
  recognisable: PublicRecognisable | null;
  personIds: string[];
  alt: string;
  masks: PublicMask[];
}

/** Who can be chosen, and what the caller may know about them. */
export interface PicturePeople {
  roster: readonly PersonSummary[];
  /** Those who were in the match; empty when the caller does not keep the playing time. */
  present: readonly string[];
  /** Have not said yes to pictures; empty when the caller may not read that. */
  withoutConsent: ReadonlySet<string>;
}

const CHUNK = 0x8000;
/** A kept picture to show: decrypted in memory only, never as a file. */
export const keptPictureUri = (id: string): string | null => pictureDataUri(keptPicture(id));
export function pictureDataUri(buffer: ArrayBuffer | null): string | null {
  if (!buffer) return null;
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:image/jpeg;base64,${btoa(text)}`;
}
export function useKeptPicture(id: string): string | null {
  const [uri, setUri] = useState(() => keptPictureUri(id));
  // Made again when the app comes back: iOS may have locked the store meanwhile.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") setUri((old) => old ?? keptPictureUri(id));
    });
    return () => listener.remove();
  }, [id]);
  return uri;
}

export function PictureAnswers({
  value,
  people,
  picture,
  onChange,
  asked,
  testID,
}: {
  value: PictureAnswersValue;
  people: PicturePeople;
  picture: { uri: string; width: number; height: number } | null;
  onChange: (change: Partial<PictureAnswersValue>) => void;
  /** Sending was tried: say what is missing. */
  asked: boolean;
  testID: string;
}) {
  const t = useTranslations("publicPosts");
  const theme = useTheme();
  const [hiding, setHiding] = useState(false);
  const picked = new Set(value.personIds);
  const present = people.present.filter((id) => people.roster.some((p) => p.id === id));
  const options = PUBLIC_RECOGNISABLE.filter(
    (r) => r !== "picked" || people.roster.length > 0 || value.recognisable === "picked",
  );
  const noWho =
    value.recognisable === null || (value.recognisable === "picked" && picked.size === 0);
  return (
    <View style={{ gap: theme.space(2) }} testID={testID}>
      <Choice<PublicRecognisable | "">
        label={t("pictures.who")}
        hint={t("pictures.whoHint")}
        options={options.map((r) => ({ value: r, label: t(`pictures.${r}`) }))}
        value={value.recognisable ?? ""}
        onChange={(r) => (r ? onChange({ recognisable: r }) : undefined)}
        name={`${testID}-who`}
        error={asked && noWho ? "required" : undefined}
      />
      {value.recognisable === "picked" ? (
        <View testID={`${testID}-people`}>
          {present.length > 0 ? (
            <Button
              kind="secondary"
              label={t("app.everyone")}
              onPress={() =>
                onChange({ personIds: [...new Set([...picked, ...present])].slice(0, 60) })
              }
              testID={`${testID}-everyone`}
            />
          ) : null}
          {people.roster.map((person) => {
            const on = picked.has(person.id);
            const without = people.withoutConsent.has(person.id);
            return (
              <Pressable
                key={person.id}
                onPress={() =>
                  onChange({
                    personIds: on
                      ? value.personIds.filter((id) => id !== person.id)
                      : [...value.personIds, person.id],
                  })
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                testID={`${testID}-person-${person.id}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: theme.space(2),
                  minHeight: theme.touch,
                }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 4,
                    borderWidth: 2,
                    borderColor: on ? theme.colors.accent : theme.colors.border,
                    backgroundColor: on ? theme.colors.accent : "transparent",
                  }}
                />
                <PersonName person={person} />
                {without && !person.protected ? (
                  <View
                    accessible
                    accessibilityLabel={t("app.noPhotoConsent")}
                    testID={`${testID}-without-${person.id}`}
                  >
                    <CrossedCamera color={theme.colors.danger} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <DraftTextField
        label={t("pictures.alt")}
        hint={t("pictures.altHint")}
        value={value.alt}
        onChange={(alt) => onChange({ alt })}
        maxLength={PUBLIC_PICTURE_ALT_MAX}
        name={`${testID}-alt`}
        error={asked && !value.alt.trim() ? "required" : undefined}
      />
      {picture ? (
        hiding || value.masks.length > 0 ? (
          <Field label={t("pictures.hide")} name={`${testID}-hide`}>
            <FaceBoxes
              {...picture}
              alt={value.alt}
              boxes={value.masks}
              onChange={(masks) => onChange({ masks })}
              testID={`${testID}-faces`}
            />
          </Field>
        ) : (
          <Button
            kind="secondary"
            label={t("pictures.hide")}
            onPress={() => setHiding(true)}
            testID={`${testID}-hide-open`}
          />
        )
      ) : null}
    </View>
  );
}
