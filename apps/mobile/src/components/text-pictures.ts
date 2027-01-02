// SPDX-License-Identifier: AGPL-3.0-only
// Pictures for the texts that the app writes (P3.28 part D): chosen with the
// phone's camera or library, and made small for the page with the editor,
// which gets them as data and never as an address.
import { IMAGE_MAX } from "@laganda/editor/messages";
import { randomUUID } from "expo-crypto";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Alert } from "react-native";

import { temporaryFile } from "../api/match-notes-outbox.ts";
import type { Photo } from "../api/text-pictures.ts";

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
  exif: false,
};
/** As wide as it is ever shown in the field. */
const SHOWN_WIDTH = 480;

/** A photo from the camera or the library; null: none, which is said when the phone refuses. */
export async function choosePhoto(
  t: (key: "pictures.cameraDenied") => string,
  from: "camera" | "library",
): Promise<Photo | null> {
  if (from === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    Alert.alert(t("pictures.cameraDenied"));
    return null;
  }
  const result =
    from === "camera"
      ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
      : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null;
}

const drop = (file: File) => {
  if (file.exists) file.delete();
};

/** The picture small, as data for the page; null when it cannot be read just now. */
export async function pageImage(uri: string): Promise<string | null> {
  let fetched: File | null = null;
  try {
    if (/^https?:/.test(uri))
      fetched = await File.downloadFileAsync(
        uri,
        // Gone at the next start, if the app is closed just now.
        temporaryFile(`${randomUUID()}.webp`, new ArrayBuffer(0)),
        { idempotent: true },
      );
    const context = ImageManipulator.manipulate(fetched?.uri ?? uri).resize({
      width: SHOWN_WIDTH,
    });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.6, base64: true });
    drop(new File(saved.uri));
    const data = `data:image/jpeg;base64,${(saved.base64 ?? "").replace(/\s/g, "")}`;
    return saved.base64 && data.length <= IMAGE_MAX ? data : null;
  } catch {
    return null;
  } finally {
    if (fetched) drop(fetched);
  }
}
