# 0089 — Our own maps

**Status:** Accepted (the maintainer's decision of 2026-12-26; P3.30: built for
the web and the app 2026-12-28; the app is not yet tried on a real phone). Widens ADR 0082, decision 9, from "My training" to every map. Builds
on ADR 0027 (web budgets), 0028 (the app) and 0034 (places).

**Context.** Places are shown with a link to OpenStreetMap: no map of our own,
no third-party script. My training needs maps, and a place, a meeting point
or a facility is easier to find on one. A map service would see the address
and the area of everybody who looks at a map, children included, and most
charge per view.

**Decision.**

1. **One file of our own.** The map is a Protomaps basemap made from
   OpenStreetMap, cut to the countries we serve, one PMTiles file in our own
   object storage. A tile is a range request to our own server. There is no
   tile server to run and no cost per view.
2. **MapLibre draws it:** MapLibre GL JS on the web (BSD-3-Clause) and
   MapLibre React Native in the app (MIT). The style, the fonts and the
   symbols are ours to serve too: a map fetches nothing from anybody else.
3. **The licence is kept.** The data is under the Open Database License. It
   may be copied and served, also by a service that costs money. Every map
   shows "© OpenStreetMap contributors" with a link, also in pictures and
   exports. We do not change the map's data, and what the clubs and the
   members have (places, routes) is a database of its own that is never put
   into the map's file.
4. **We never use OpenStreetMap's own tile servers.** Their policy forbids
   that for an app like ours, and downloading areas above all.
5. **The map is an addition, never the only way.** The address, the directions
   and the link to OpenStreetMap stay. A server without a map file, a page
   without JavaScript and a phone without a network show those, and a route
   is drawn on an empty background.
6. **Loaded when it is looked at.** The library is about 264 KB compressed and
   its worker 141 KB, more than a whole page may have. It is never part of a
   page's initial JavaScript: a map is opened with a tap, or loads when it
   scrolls into view on pages whose purpose is the map.
7. **No search for addresses** in the first version. A place is put on the map
   by hand. A geocoder is a service of its own, and a decision of its own.
8. **Nothing about who looked at what.** Requests for tiles carry no cookie,
   and the server does not log which tiles an address fetched.

**The trial (2026-12-28).** With the published map of 2026-12-27, whose most
detailed level is 15.

*The file's size* (`pnpm ops:maps fetch --dry-run --max-zoom <n>`; the
countries' outlines with 25 km outside them):

| Area | zoom 12 | 13 | 14 | 15 |
|---|---|---|---|---|
| Sweden | 675 MB | 1.2 GB | 1.9 GB | 3.3 GB |
| Norway | 542 MB | 1.0 GB | 1.8 GB | 3.2 GB |
| Both | 1.1 GB | 2.0 GB | 3.4 GB | 5.9 GB |

A town with 30 × 33 km around it is 12.4 MB to zoom 15 (cut out in 7 s, 13 MB
fetched). *Not measured:* cutting out and uploading all of Sweden and Norway;
the machine of the trial had no room. `time pnpm ops:maps fetch` on the server
measures it.

*One view of a town* (that town's file in our own storage, through Caddy and
Garage on the same machine; the production build, empty browser cache; from the
tap until the map is drawn, the median of five):

| Browser | Time | Pieces of the map | The library |
|---|---|---|---|
| Computer, 1280 px | 1.1 s | 125 KB in 7 requests | 420 KB |
| Phone's size, 360 px | 1.0 s | 64 KB in 3 requests | 420 KB |
| The same, processor slowed to a quarter | 1.3 s | 64 KB | 420 KB |
| The same, and a line of 1.6 Mbit/s with 150 ms | 4.3 s | 64 KB | 420 KB |

So a first view is under 0.6 MB, of the 1 MB it may be, and the next only
fetches the map. Zooming out once took another 35 KB. The library's part is
what a cheap phone waits for, on its line more than in its processor. *Not
measured:* a real cheap phone, and a phone's graphics (the browser of the trial
drew with the processor alone). To measure: open a place's map on such a phone
with the browser's remote debugging, tab Performance.

*The app* was read about before it was built: see "The app, before it was
built" below.

**How it is built** (part A and B; `docs/operations/maps.md`).

9. **Zoom 15.** Zoom 14 is 2.5 GB smaller, but lacks car parks, bus stops,
   most houses and house numbers, which is what somebody who is on the way to
   a hall looks for.
10. **Straight from storage.** Caddy sends the pieces from Garage's web port,
    on the page's own host, without cookies and without a log. Neither Next.js
    nor the API is in the way. The bucket holds only the map.
11. **A small document beside the file** says which one is served, and
    `GET /maps/current` passes it on. A renewal has a new name, the old file
    stays until the renewal after, so an open map goes on.
12. **The style is our own,** about 20 layers in the product's colours, light
    and dark. MapLibre draws labels in the page's typeface when no font files
    are named, so the web has no fonts and no symbols to fetch.
13. **The button is the server's** and the map plain DOM: the page's shared
    listener fetches the code at the first tap. MapLibre's sheet is not used;
    the few rules it needs are ours and come with it.
14. **The CSP** has one more Trusted Types policy on the two pages with a map,
    for the worker. No other host is allowed anywhere.
15. **For development and CI** a small map of streets that do not exist is
    generated. The real file is never in the repository.

**How the app does it** (part C, built 2026-12-28).

16. **The same map, by range from our server.** The style is one file for both
    (`packages/shared/src/map-style.ts`). The app reads the map file on the
    API's host, through the same rule in Caddy: no cookie, no login and no log.
    The map is asked for with a button; the library's code is run then and not
    when the app starts.
17. **The library calls nobody else.** Read in the source of both native parts:
    it has no telemetry. Its own style server (`demotiles.maplibre.org`) is
    asked in two cases. An address that begins with `maplibre://` is the first,
    and we have none. The other is iOS, which fetches a style of its own when a
    map is made, before it gets ours: `MLNTileServerBaseURL` in the app's
    Info.plist points that at `file:///dev/null`. CI looks at every name the
    emulator looks up while the flows run, and fails on another map server. On
    iOS this is read and not seen: P4.2.
18. **No position.** The library's manifest asks for the phone's location; the
    build takes both permissions out, and `check-store-bundle.sh` refuses a
    bundle that has them. There is no "where am I".
19. **Nothing is logged.** The library writes the number of a piece of the map
    in the phone's log when it cannot be read. Its log is off.
20. **Our own letters.** `pnpm dev:map-glyphs` makes glyph files from the app's
    Figtree with a small program of ours, without a new dependency: 163 KB for
    all the characters that the typeface has, of which a Swedish town needs one
    file of 80 KB (49 KB where the proxy compresses it), once per phone. They are a module of the
    API, and `GET /maps/glyphs/<version>/<font>/<range>.pbf` sends them with an
    address that changes with the content. A range that Figtree lacks is an
    empty file, not a 404: the library waits with a whole piece of the map until
    every range in its names has been answered. The Northern Sami letter "ŧ" is
    not in Figtree and is drawn as "t". The web needs none of this.
21. **"Drawn" is looked for.** The library says that it has finished also when
    the file could not be read. The app asks it what is on the map, and counts
    the map as drawn when something of the file is. If nothing is in 20
    seconds, the sentence "Kartan kunde inte visas" takes the map's place.
22. **Without the library's native part** the app asks first, and never loads the
    library's code: it would stop the app. The library is part of the native
    fingerprint, so the build has a new runtime version by itself, and updates
    for it do not reach the apps from before (ADR 0028).
23. **Two fingers move the map,** one scrolls the page. The plus, minus and back
    buttons do the same without the gesture. A screen reader meets a picture
    with the place's name, the buttons and the link; the position is in the
    text below.
24. **Kept on the phone:** what has been looked at, in the library's own cache
    (at most 50 MB), so a place can be seen again without a network. It says
    which areas somebody has looked at, never who, and is not in a backup. It
    stays when one logs out. *Not built:* fetching the map around the coming
    week's places in advance, which needs a part of the server that cuts files.

*The app's size.* JavaScript: 9.37 to 9.50 MiB of the 20 it may be. The native
code is 10.8 MB for arm64 (3.8 MB compressed) and 11.2 MB for the emulator's
processor (3.8). What the whole app grows by is shown in CI's summary
(`apps/mobile/scripts/measure-app-size.sh`), and with two files, the build from
before the library and the one after, as a difference. iOS is *not measured*.

**The app, before it was built (read 2026-12-28).** MapLibre React Native
11.5.2 (MIT) uses MapLibre Native 13.6.1 on Android and 6.31.0 on iOS
(BSD-2-Clause) and works with our Expo and React Native.

- *By range from our server:* yes, since Android 11.8 and iOS 6.10, with the
  address `pmtiles://https://…`. The source asks for the header, the directory
  and each tile with a range. What has been fetched is kept in the ordinary
  cache since Android 13.3 and iOS 6.27.
- *From the phone's own storage:* `pmtiles://file://…` with an absolute path,
  according to the Android documentation, and the shared source handles file
  addresses on both. A file in the app's package does not work
  (`pmtiles://asset://`). MapLibre's offline packs do not take PMTiles, also
  according to the documentation: the map around the week's places would be a
  small file that our server cuts out and the app downloads.
- *Labels:* only Chinese, Japanese and Korean letters are drawn from the
  phone's typefaces. The app needs glyph files, made from Figtree and served by
  us, which the web does not.
- *Size:* the Android library is 10.8 MB for arm64, 3.8 MB compressed, and 0.7
  MB of Java code compressed. iOS: the framework for all kinds of devices is
  10 MB as a zip file. What the store's download grows by is *not measured*;
  build the app with and without the library and compare.
- *It is native:* a new build in both stores, and updates over the air stop
  reaching the old one.

**Consequences.** One more file to renew, a few times a year, and 6 GB of
storage for it, 12 GB from the first renewal. The app gets a
native library, which needs a new build in the stores. Self-hosters fetch the
file with one command, or run without maps.

**Alternatives considered.** *A free public tile service:* no fee and no
limits, but no promise of being there, and it sees who looks. *A paid map
service:* a cost per view, one more sub-processor. *Leaflet with drawn
pictures:* a sixth of the size on the web, but needs a tile server that draws
pictures and gives nothing for the app.
