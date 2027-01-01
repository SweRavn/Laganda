// SPDX-License-Identifier: AGPL-3.0-only
// A picture in an exercise's or an announcement's text (ADR 0088), with its
// room kept while it is fetched.
import type { TextPicture } from "@laganda/shared";
import { Image } from "expo-image";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import type { Kept } from "../api/kept-pictures.ts";
import { useTheme } from "../theme.ts";
import { Muted } from "./ui.tsx";

/** One of a text's pictures, from the phone; `alt` is what the text says that it shows. */
export function KeptPicture({
  picture,
  kept,
}: {
  picture: TextPicture & { alt: string | null };
  kept: Kept;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const uri = kept(picture.id);
  if (!picture.images && !uri)
    return (
      <Muted testID={`picture-waiting-${picture.id}`}>
        {t(picture.status === "failed" ? "training.pictureFailed" : "training.pictureProcessing")}
      </Muted>
    );
  const ratio = picture.width && picture.height ? picture.width / picture.height : 4 / 3;
  // The same room before and after it is here, so that the text does not move.
  return (
    <View
      style={{
        width: "100%",
        aspectRatio: ratio,
        borderRadius: 8,
        overflow: "hidden",
        backgroundColor: theme.colors.surface,
        justifyContent: "center",
      }}
    >
      {uri ? (
        <Image
          source={{ uri }}
          contentFit="contain"
          // Already a file on the phone: not stored once more.
          cachePolicy="memory"
          accessibilityLabel={picture.alt || t("training.altMissing")}
          style={{ width: "100%", height: "100%" }}
          testID={`training-picture-${picture.id}`}
        />
      ) : (
        <Muted style={{ textAlign: "center" }} testID={`picture-missing-${picture.id}`}>
          {t("training.plan.offlinePicture")}
        </Muted>
      )}
    </View>
  );
}
