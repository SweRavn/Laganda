// SPDX-License-Identifier: AGPL-3.0-only
// The map itself (P3.30 part C, ADR 0089), drawn by MapLibre from our own file
// and letters. Only place-map.tsx loads this module, when a map is asked for
// and the app has the library's native part: importing the library without it
// throws. The library asks no other address than the two in the style, and
// logs nothing: its messages name the pieces of the map that were read.
//
// One finger scrolls the page, two move the map. All it shows is also said in
// the text below it, so a screen reader meets one picture with a name, the
// buttons and the link, not the map's insides.
import type { CurrentMap } from "@laganda/shared";
import { MAP_SOURCE, mapStyle, MAX_ZOOM, PLACE_ZOOM } from "@laganda/shared/map-style";
import {
  Camera,
  type CameraRef,
  type LogLevel,
  LogManager,
  Map,
  type MapRef,
} from "@maplibre/maplibre-react-native";
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  type GestureResponderEvent,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useLocale, useTranslations } from "use-intl";

import { appConfig } from "../config.ts";
import { type Theme, useTheme } from "../theme.ts";
import { Text } from "./text.tsx";

// Not in the library's list of levels, but in both its native parts.
LogManager.setLogLevel("none" as LogLevel);
LogManager.onLog(() => true);

const STEP_MS = 250;
/** Nothing drawn in this time: the text, not an empty box. */
const PATIENCE_MS = 20_000;

export interface NativeMapProps {
  map: NonNullable<CurrentMap["map"]>;
  name: string;
  /** Latitude, longitude. */
  at: readonly [number, number];
  onFailed: () => void;
}

/** Our style with the place in it. */
function styleOf({ map, at }: NativeMapProps, theme: Theme, language: string, still: boolean) {
  const style = mapStyle({
    source: { url: `pmtiles://${appConfig.apiUrl}${map.path}` },
    font: ["Figtree"],
    ...(map.glyphs ? { glyphs: `${appConfig.apiUrl}${map.glyphs}` } : {}),
    dark: theme.dark,
    language,
  });
  // A server from before the letters: the map without names.
  const layers = map.glyphs ? style.layers : style.layers.filter((l) => l.type !== "symbol");
  return {
    ...style,
    ...(still ? { transition: { duration: 0, delay: 0 } } : {}),
    sources: {
      ...style.sources,
      place: {
        type: "geojson" as const,
        data: { type: "Point" as const, coordinates: [at[1], at[0]] },
      },
    },
    layers: [
      ...layers,
      {
        id: "place",
        type: "circle" as const,
        source: "place",
        paint: {
          "circle-radius": 9,
          "circle-color": theme.colors.accent,
          "circle-stroke-width": 3,
          "circle-stroke-color": theme.colors.surface,
        },
      },
    ],
  };
}

export function NativeMap(props: NativeMapProps) {
  const { map, name, at, onFailed } = props;
  const t = useTranslations("map");
  const theme = useTheme();
  const language = useLocale();
  const window = useWindowDimensions();
  const drawing = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [drawn, setDrawn] = useState(false);
  const [twoFingers, setTwoFingers] = useState(false);
  const still = useReducedMotion();
  const style = useMemo(
    () => styleOf(props, theme, language, still),
    [map.path, map.glyphs, at[0], at[1], theme, language, still],
  );
  const center: [number, number] = [at[1], at[0]];

  useEffect(() => {
    if (drawn) return;
    const timer = setTimeout(onFailed, PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [drawn, onFailed]);

  /**
   * The library says that it has finished also when the file could not be
   * read. What is on the map tells: something of the file, not the pin alone.
   */
  const look = () => {
    if (drawn) return;
    const layers = style.layers.filter((l) => "source" in l && l.source === "map").map((l) => l.id);
    drawing.current?.queryRenderedFeatures({ layers }).then(
      (found) => found.length > 0 && setDrawn(true),
      () => undefined,
    );
  };
  const duration = still ? 0 : STEP_MS;
  const zoom = (by: number) => {
    drawing.current?.getZoom().then(
      (now) => camera.current?.zoomTo(Math.min(MAX_ZOOM, now + by), { duration }),
      () => undefined,
    );
  };
  const touches = (event: GestureResponderEvent) =>
    setTwoFingers(event.nativeEvent.touches.length > 1);

  return (
    <View
      style={{
        height: Math.min(320, window.height * 0.45),
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        overflow: "hidden",
      }}
    >
      <View
        style={StyleSheet.absoluteFill}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onTouchStart={touches}
        onTouchEnd={touches}
        onTouchCancel={() => setTwoFingers(false)}
      >
        <Map
          ref={drawing}
          // The library has an older release of the style's types.
          mapStyle={style as unknown as ComponentProps<typeof Map>["mapStyle"]}
          // In a page that scrolls: the other kind of view moves on its own.
          androidView="texture"
          // Ours is below, always in full.
          attribution={false}
          logo={false}
          compass={false}
          // iOS moves the map with the two fingers that zoom, also when this is off.
          dragPan={Platform.OS === "android" && twoFingers}
          touchRotate={false}
          touchPitch={false}
          doubleTapHoldZoom={false}
          onDidFinishRenderingFrameFully={look}
          onDidFinishRenderingMapFully={look}
          onDidFailLoadingMap={onFailed}
        >
          <Camera
            ref={camera}
            initialViewState={{ center, zoom: PLACE_ZOOM }}
            maxZoom={MAX_ZOOM}
            maxBounds={map.bounds}
          />
        </Map>
      </View>
      {/* What a screen reader meets, and where a test sees that the map is drawn. */}
      <View
        style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
        pointerEvents="none"
        accessible
        accessibilityRole="image"
        accessibilityLabel={t("label", { name })}
        accessibilityState={{ busy: !drawn }}
        testID={drawn ? "place-map-drawn" : "place-map-drawing"}
      >
        {drawn ? null : <ActivityIndicator color={theme.colors.accent} />}
      </View>
      <View style={{ position: "absolute", top: 8, right: 8, gap: 8 }}>
        <MapButton label={t("zoomIn")} onPress={() => zoom(1)} testID="place-map-in">
          <Path d="M12 5v14M5 12h14" />
        </MapButton>
        <MapButton label={t("zoomOut")} onPress={() => zoom(-1)} testID="place-map-out">
          <Path d="M5 12h14" />
        </MapButton>
        <MapButton
          label={t("back")}
          onPress={() => camera.current?.easeTo({ center, zoom: PLACE_ZOOM, duration })}
          testID="place-map-back"
        >
          <Circle cx={12} cy={12} r={5} />
          <Path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
        </MapButton>
      </View>
      <Pressable
        onPress={() => void Linking.openURL(MAP_SOURCE.url)}
        accessibilityRole="link"
        accessibilityLabel={MAP_SOURCE.text}
        hitSlop={{ top: 16, right: 8 }}
        testID="place-map-source"
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          maxWidth: "100%",
          minHeight: 28,
          justifyContent: "center",
          paddingHorizontal: 8,
          backgroundColor: theme.colors.surface,
          borderTopRightRadius: 8,
        }}
      >
        <Text
          style={{
            color: theme.colors.fg,
            fontSize: theme.type.tiny,
            textDecorationLine: "underline",
          }}
        >
          {MAP_SOURCE.text}
        </Text>
      </Pressable>
    </View>
  );
}

function MapButton({
  label,
  onPress,
  testID,
  children,
}: {
  label: string;
  onPress: () => void;
  testID: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({
        width: theme.touch,
        height: theme.touch,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Svg
        width={24}
        height={24}
        viewBox="0 0 24 24"
        fill="none"
        stroke={theme.colors.accent}
        strokeWidth={2}
        strokeLinecap="round"
      >
        {children}
      </Svg>
    </Pressable>
  );
}

/** The phone's "reduce motion": the map jumps instead of gliding. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let current = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (on) => current && setReduced(on),
      () => undefined,
    );
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}
