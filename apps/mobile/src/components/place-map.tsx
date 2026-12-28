// SPDX-License-Identifier: AGPL-3.0-only
// A place in the app (P3.30 part C, ADR 0089): its name, address, directions
// and the link to OpenStreetMap as text, and a button that shows it on our own
// map. The map is fetched and drawn only when the button is pressed. Whatever
// is missing then (the server's map file, the network, the library's native
// part in an app from before it), the button gives a sentence, and the text
// stands as it did.
import type { CurrentMap } from "@laganda/shared";
import { mapCovers } from "@laganda/shared/map-style";
import { useQueryClient } from "@tanstack/react-query";
import {
  Component,
  type ComponentType,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from "react";
import { Linking, TurboModuleRegistry, View } from "react-native";
import { useTranslations } from "use-intl";

import type { ActivityDetail } from "../api/queries.ts";
import { currentMapQuery } from "../api/queries.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import type * as NativeMapModule from "./native-map.tsx";
import type { NativeMapProps } from "./native-map.tsx";
import { Body, Button, Muted } from "./ui.tsx";

type Place = NonNullable<ActivityDetail["location"]>;

/** What the page says of a place; `children` stand between the address and the directions. */
export function PlaceDetails({
  place,
  linkTestID,
  children,
}: {
  place: Place;
  linkTestID: string;
  children?: ReactNode;
}) {
  const t = useTranslations("activities");
  const address = [place.street, [place.postalCode, place.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const { latitude, longitude, mapUrl } = place;
  return (
    <>
      <Body style={{ fontWeight: "600" }}>{place.name}</Body>
      {address ? <Muted>{address}</Muted> : null}
      {children}
      {place.directions ? <Body>{place.directions}</Body> : null}
      {latitude !== null && longitude !== null ? (
        <PlaceMap name={place.name} latitude={latitude} longitude={longitude} />
      ) : null}
      {mapUrl ? (
        <Button
          kind="secondary"
          label={t("map")}
          onPress={() => void Linking.openURL(mapUrl)}
          testID={linkTestID}
        />
      ) : null}
    </>
  );
}

type State =
  | { is: "closed" | "opening" | "failed" }
  | { is: "open"; map: NativeMapProps["map"]; Map: ComponentType<NativeMapProps> };

function PlaceMap({
  name,
  latitude,
  longitude,
}: {
  name: string;
  latitude: number;
  longitude: number;
}) {
  const t = useTranslations("map");
  const theme = useTheme();
  const { api } = useSession();
  const client = useQueryClient();
  const [state, setState] = useState<State>({ is: "closed" });
  /** The latest press: an answer to an earlier one changes nothing. */
  const press = useRef(0);
  const failed = useCallback(() => setState({ is: "failed" }), []);
  // Five decimals: a metre.
  const at = [Number(latitude.toFixed(5)), Number(longitude.toFixed(5))] as const;

  const show = async () => {
    const mine = ++press.current;
    setState({ is: "opening" });
    const opened = await open(async () => {
      const query = currentMapQuery(api);
      try {
        return await client.fetchQuery(query);
      } catch {
        // No connection: the map's address as last heard; the phone may have the pieces.
        return client.getQueryData<CurrentMap>(query.queryKey);
      }
    }, at);
    if (press.current === mine) setState(opened ? { is: "open", ...opened } : { is: "failed" });
  };
  const hide = () => {
    press.current++;
    setState({ is: "closed" });
  };
  const isOpen = state.is === "open";
  return (
    <View style={{ gap: theme.space(2) }}>
      {isOpen ? (
        <>
          <MapBoundary onFailed={failed}>
            <state.Map map={state.map} name={name} at={at} onFailed={failed} />
          </MapBoundary>
          <Muted testID="place-map-position">
            {t("marked", {
              name,
              position: t("position", { latitude: String(at[0]), longitude: String(at[1]) }),
            })}
          </Muted>
          <Muted>{t("twoFingers")}</Muted>
        </>
      ) : null}
      {state.is === "failed" ? (
        <View accessibilityLiveRegion="polite" testID="place-map-failed">
          <Body>{t("failed")}</Body>
        </View>
      ) : null}
      <Button
        kind="secondary"
        label={isOpen ? t("hide") : t("show")}
        busy={state.is === "opening"}
        onPress={() => (isOpen ? hide() : void show())}
        testID="place-map-toggle"
      />
    </View>
  );
}

/** All that a map needs, or null when any of it is missing. */
async function open(
  current: () => Promise<CurrentMap | undefined>,
  at: readonly [number, number],
): Promise<{ map: NativeMapProps["map"]; Map: ComponentType<NativeMapProps> } | null> {
  // Asked first: importing the library throws in an app without its native part.
  // Updates over the air reach only apps with the same native code (ADR 0028);
  // this holds also where that rule does not (a development build).
  if (!TurboModuleRegistry.get("MLRNMapViewModule")) return null;
  const map = (await current())?.map;
  if (!map || !mapCovers(map.bounds, at)) return null;
  try {
    // Run now, not when the app starts: the module is in the bundle, and `require` runs it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- in place of import(), which Jest cannot run here
    const { NativeMap: Map } = require("./native-map.tsx") as typeof NativeMapModule;
    return { map, Map };
  } catch {
    return null;
  }
}

/** The library fails while drawing: the sentence, not the whole screen. */
class MapBoundary extends Component<{ onFailed: () => void; children: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFailed();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
