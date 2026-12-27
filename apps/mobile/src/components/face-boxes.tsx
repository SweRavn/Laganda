// SPDX-License-Identifier: AGPL-3.0-only
// "Dölj ett ansikte" (P3.11 part C, ADR 0077, decision 14): boxes over a
// picture, dragged with a finger or moved with buttons (for those who use a
// screen reader or cannot drag). They are kept as shares of the picture; the
// worker takes what is under them out of the stored files.
import {
  changeBox,
  FACE_BOX_STEP as STEP,
  type FaceBox,
  NEW_FACE_BOX,
  PUBLIC_MASKS_MAX,
} from "@laganda/shared";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { type GestureResponderEvent, PanResponder, View } from "react-native";
import { useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { Body, Button, Muted } from "./ui.tsx";

const MOVES = [
  ["left", "←", -1, 0, false],
  ["right", "→", 1, 0, false],
  ["up", "↑", 0, -1, false],
  ["down", "↓", 0, 1, false],
  ["larger", "+", 1, 1, true],
  ["smaller", "−", -1, -1, true],
] as const;

/** One box: it follows the finger. */
function Box({
  box,
  label,
  frame,
  onMove,
}: {
  box: FaceBox;
  label: string;
  frame: { width: number; height: number };
  onMove: (dx: number, dy: number) => void;
}) {
  // The responder is made once; what it needs is read when a finger moves.
  const latest = useRef({ frame, onMove });
  useEffect(() => {
    latest.current = { frame, onMove };
  });
  const last = useRef({ x: 0, y: 0 });
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: ({ nativeEvent }: GestureResponderEvent) => {
          last.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
        },
        onPanResponderMove: ({ nativeEvent }: GestureResponderEvent) => {
          const { frame: size, onMove: move } = latest.current;
          const { x, y } = last.current;
          last.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
          move((nativeEvent.pageX - x) / size.width, (nativeEvent.pageY - y) / size.height);
        },
      }),
    [],
  );
  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityLabel={label}
      style={{
        position: "absolute",
        left: box.x * frame.width,
        top: box.y * frame.height,
        width: box.width * frame.width,
        height: box.height * frame.height,
        backgroundColor: "rgba(0,0,0,0.75)",
        borderWidth: 2,
        borderColor: "#ffffff",
      }}
    />
  );
}

export function FaceBoxes({
  uri,
  alt,
  width,
  height,
  boxes,
  max = PUBLIC_MASKS_MAX,
  onChange,
  testID,
}: {
  uri: string;
  alt: string;
  width: number;
  height: number;
  boxes: readonly FaceBox[];
  max?: number;
  onChange: (boxes: FaceBox[]) => void;
  testID: string;
}) {
  const t = useTranslations("publicPosts");
  const theme = useTheme();
  const [shownWidth, setShownWidth] = useState(0);
  const frame = { width: shownWidth, height: (shownWidth * height) / width };
  const change = (index: number, dx: number, dy: number, size: boolean) =>
    onChange(boxes.map((b, i) => (i === index ? changeBox(b, dx, dy, size) : b)));
  return (
    <View style={{ gap: theme.space(2) }} testID={testID}>
      <Muted>{t("app.hideHint")}</Muted>
      <View
        onLayout={({ nativeEvent }) => setShownWidth(nativeEvent.layout.width)}
        style={{ width: "100%", aspectRatio: width / height }}
      >
        <Image
          source={{ uri }}
          accessibilityLabel={alt}
          style={{ width: "100%", height: "100%" }}
          contentFit="contain"
        />
        {shownWidth > 0
          ? boxes.map((box, i) => (
              <Box
                key={i}
                box={box}
                label={t("pictures.box", { n: i + 1 })}
                frame={frame}
                onMove={(dx, dy) => change(i, dx, dy, false)}
              />
            ))
          : null}
      </View>
      {boxes.map((_box, i) => (
        <View key={i} style={{ gap: theme.space(1) }}>
          <Body style={{ fontWeight: "600" }}>{t("pictures.box", { n: i + 1 })}</Body>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
            {MOVES.map(([key, sign, dx, dy, size]) => (
              <Button
                key={key}
                kind="secondary"
                label={sign}
                accessibilityLabel={t(`app.box.${key}`, { n: i + 1 })}
                onPress={() => change(i, dx * STEP, dy * STEP, size)}
                testID={`${testID}-${i + 1}-${key}`}
              />
            ))}
          </View>
          <Button
            kind="secondary"
            label={t("pictures.removeBox", { n: i + 1 })}
            onPress={() => onChange(boxes.filter((_, n) => n !== i))}
            testID={`${testID}-${i + 1}-remove`}
          />
        </View>
      ))}
      {boxes.length < max ? (
        <Button
          kind="secondary"
          label={t("pictures.addBox")}
          onPress={() => onChange([...boxes, { ...NEW_FACE_BOX }])}
          testID={`${testID}-add`}
        />
      ) : null}
    </View>
  );
}
