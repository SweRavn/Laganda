// SPDX-License-Identifier: AGPL-3.0-only
// What is behind the text of the tabs' header in a club's look (P3.32 part B,
// ADR 0092): its colour, its pattern (the same tiles as on the web, drawn
// with react-native-svg) or its own picture, and its line. The colours are
// computed (theme.ts). The picture is kept on the phone by its ID, as the
// logo; until it has come, or without a network, the colour is there.

import { patternDrawing } from "@laganda/shared";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";

import { useTheme } from "../theme.ts";
import type { Look } from "./club-mark.tsx";

const hidden = { accessible: false, importantForAccessibility: "no-hide-descendants" } as const;

function Tiles({ pattern, colour }: { pattern: string | null; colour: string }) {
  const drawing = patternDrawing(pattern);
  if (!drawing) return null;
  const { width, height, shape } = drawing;
  return (
    <Svg style={StyleSheet.absoluteFill} testID={`header-pattern-${pattern}`}>
      <Defs>
        <Pattern id="tile" width={width} height={height} patternUnits="userSpaceOnUse">
          <Path
            d={shape.d}
            {...(shape.line
              ? { fill: "none", stroke: colour, strokeWidth: shape.line }
              : { fill: colour })}
          />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#tile)" />
    </Svg>
  );
}

export function ClubHeaderBackground({ picture }: { picture?: Look["headerPicture"] }) {
  const theme = useTheme();
  const { club } = theme.header;
  if (!club) return null;
  const line = theme.clubLine ?? theme.colors.border;
  return (
    <View {...hidden} style={{ flex: 1, backgroundColor: club.bg }} testID="club-header">
      <View style={{ flex: 1, overflow: "hidden" }}>
        {club.backdrop === "picture" ? (
          picture ? (
            <Image
              source={{ uri: picture.small, cacheKey: `club-header:${picture.id}` }}
              recyclingKey={picture.id}
              cachePolicy="disk"
              contentFit="cover"
              transition={0}
              style={[StyleSheet.absoluteFill, { opacity: club.picture }]}
              testID={`club-header-picture-${picture.id}`}
            />
          ) : null
        ) : (
          <Tiles pattern={club.backdrop} colour={club.pattern} />
        )}
      </View>
      {/* Classic: two thin lines, as on the web. */}
      <View
        style={
          club.style === "classic"
            ? { height: 4, borderTopWidth: 1, borderBottomWidth: 1, borderColor: line }
            : { height: 3, backgroundColor: line }
        }
      />
    </View>
  );
}
