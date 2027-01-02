// SPDX-License-Identifier: AGPL-3.0-only
// What was written in the app and not sent (P3.28 part D): that it is there
// again, and its pictures for the editor.
import { useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import type { TextDraft } from "../api/text-drafts.ts";
import { keepPhoto } from "../api/text-pictures.ts";
import { keptTextPicture } from "../cache/account-cache.ts";
import { pictureDataUri } from "./post-picture.tsx";
import type { FieldPictures, KnownPicture } from "./text-editor.tsx";
import { choosePhoto } from "./text-pictures.ts";
import { Body, LinkButton } from "./ui.tsx";

/** Said for as long as the screen is open: it is not what others see. */
export function DraftKept({
  writing: { restored, outdated, startOver },
}: {
  writing: Pick<TextDraft<object>, "restored" | "outdated" | "startOver">;
}) {
  const t = useTranslations();
  if (!restored) return null;
  return (
    <View testID="draft-restored">
      <Body>{t(outdated ? "appEditor.outdated" : "trainingProgrammes.app.restored")}</Body>
      <LinkButton
        label={t("trainingProgrammes.app.startOver")}
        onPress={startOver}
        testID="draft-start-over"
      />
    </View>
  );
}

/** The draft's pictures beside those that the text has on the server. */
export function useDraftPictures(
  { pictures, addPicture }: Pick<TextDraft<object>, "pictures" | "addPicture">,
  stored: readonly KnownPicture[],
): Pick<FieldPictures, "known" | "add"> {
  const t = useTranslations();
  // Decrypted once each, in memory only.
  const shown = useRef(new Map<string, string | null>());
  const [, setAdded] = useState(0);
  const uri = (id: string) => {
    const known = shown.current.get(id);
    if (known) return known;
    const made = pictureDataUri(keptTextPicture(id));
    shown.current.set(id, made);
    return made;
  };
  return {
    known: [...stored, ...pictures.map(({ id }) => ({ id, alt: "", uri: uri(id) }))],
    add: async (from) => {
      const photo = await choosePhoto(t, from);
      if (!photo) return null;
      try {
        const picture = await keepPhoto(photo);
        if (!picture) throw new Error("no store is open");
        addPicture(picture);
        setAdded((n) => n + 1);
        return picture.id;
      } catch {
        Alert.alert(t("cashDesks.app.photoFailed"));
        return null;
      }
    },
  };
}
