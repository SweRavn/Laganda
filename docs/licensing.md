# Licensing

Laganda is licensed under **AGPL-3.0-only** (see `LICENSE`) with an
additional permission for app-store distribution
(see [`LICENSE-APP-STORE-EXCEPTION.md`](../LICENSE-APP-STORE-EXCEPTION.md)).
Source files carry the header `SPDX-License-Identifier: AGPL-3.0-only`; the
exception applies to the whole repository.

## Why AGPL-3.0

Anyone may use, modify and host Laganda, but whoever offers a modified version
as a network service must make their source code available to its users
(section 13). This prevents closed forks of the hosted service.

Consequence for us: the web and mobile apps must show a visible **"Source code"
link** pointing to the exact source of the running version (web: the footer
and `/about`; app: the About screen). The API exposes `/api/v1/meta/source`.

## Compatibility rules

AGPL-3.0 code may include and link code under licences that are compatible with
it:

- **Allowed (allow list):** MIT, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD,
  Apache-2.0, MPL-2.0, Zlib, Unlicense, CC0-1.0, Python-2.0, BlueOak-1.0.0,
  LGPL-2.1-or-later, LGPL-3.0, GPL-3.0, AGPL-3.0. CC-BY-4.0 for assets/data only.
- **Not allowed to be linked/bundled:** GPL-2.0-only, SSPL, BUSL/BSL, FSL,
  Elastic License, Commons Clause, CC-*-NC, "source-available" or proprietary
  licences, and packages without a licence.

**Separate programs** that we only talk to over a network or run as their own
process (database, identity provider, virus scanner, monitoring) are not part
of our program in the licence sense; their licence must only permit running
them. Even so, we prefer open-source ones so that self-hosting needs no
proprietary software.

CI runs a licence check on the full dependency tree (`pnpm licenses:check`) and
fails on anything outside the allow list. Exceptions need an ADR. The
container images get the same check on the npm packages in their SBOM
(`.github/workflows/images.yml`, `packages/config/scripts/check-image-licenses.ts`).

## Review of the proposed stack

Checked October 2026. Licences of individual versions must still be confirmed
by the CI check when added.

### Bundled into our code (must be compatible) — all compatible

| Component | Licence |
|---|---|
| TypeScript | Apache-2.0 |
| Node.js | MIT |
| NestJS | MIT |
| Fastify | MIT |
| Drizzle ORM / drizzle-kit | Apache-2.0 |
| Zod | MIT |
| node-postgres (`pg`) | MIT |
| Graphile Worker | MIT |
| Socket.IO / `ws` (planned) | MIT |
| Next.js | MIT |
| React | MIT |
| React Native | MIT |
| Expo SDK, Expo Router | MIT |
| TanStack Query, TanStack Virtual (`@tanstack/react-query`, `@tanstack/react-virtual`) | MIT |
| next-intl (web i18n; server-side only at P0.9) | MIT |
| Tailwind CSS (`tailwindcss`, `@tailwindcss/postcss`; build time) | MIT |
| Radix UI primitives (`@radix-ui/react-dropdown-menu`) | MIT |
| Mobile app (P0.10): expo-auth-session, expo-web-browser, expo-secure-store, expo-local-authentication, expo-localization, expo-updates, expo-screen-capture, expo-crypto, expo-file-system and the other `expo-*` modules | MIT |
| Push notifications in the app (P1.7): expo-notifications (with badgin, MIT) | MIT |
| intl-messageformat (notification texts in the API and worker, P1.7; also the catalogue check) | BSD-3-Clause |
| react-native-mmkv, react-native-nitro-modules | MIT |
| react-native-svg, react-native-safe-area-context, react-native-screens, react-native-reanimated, react-native-worklets, react-native-gesture-handler, `@react-native-community/netinfo` | MIT |
| use-intl (mobile i18n, next-intl's core), `@formatjs/intl-pluralrules` | MIT |
| `@tanstack/react-query-persist-client`, `@tanstack/query-sync-storage-persister` | MIT |
| jest, jest-expo, `@testing-library/react-native` (mobile tests; dev only) | MIT |
| Maestro (mobile end-to-end flows; CI tool, not a dependency) | Apache-2.0 |
| oasdiff (breaking-change check; CI tool run through Go's module proxy, not a dependency) | Apache-2.0 |
| `openid-client` / `jose` (OIDC/JWT) | MIT |
| Stripe SDK (`stripe`) | MIT (not used: P1.13 part B calls Stripe's REST API with `fetch`) |
| pdfkit (invoice PDFs in the worker, P1.13; with its dependencies fontkit, linebreak, png-js, crypto-js, jpeg-exif) | MIT (dependencies MIT, BSD-3-Clause) |
| @faker-js/faker (seed data) | MIT |
| @nestjs/common, @nestjs/core, @nestjs/platform-fastify | MIT |
| reflect-metadata | Apache-2.0 |
| rxjs | Apache-2.0 |
| fastify, @fastify/helmet, @fastify/cors, @fastify/rate-limit | MIT |
| @asteasolutions/zod-to-openapi | MIT |
| pino | MIT |
| ioredis (Valkey client) | MIT |
| graphile-worker | MIT |
| openapi-fetch | MIT |
| OpenTelemetry JS SDK and instrumentations (`@opentelemetry/*`) | Apache-2.0 |
| import-in-the-middle | Apache-2.0 |
| Vitest, Playwright | MIT, Apache-2.0 |
| Figtree (the typeface; font files in `apps/web/src/fonts` and `apps/mobile/assets/fonts`, not a package) | OFL-1.1: free to use and bundle with software of any licence, not to be sold by itself; its licence text lies beside the files |
| maplibre-gl (the map on the web, P3.30; with its own dependencies) | BSD-3-Clause (dependencies ISC, BSD-2-Clause, BSD-3-Clause, MIT) |
| pmtiles (reads the map file; with fflate) | BSD-3-Clause (fflate MIT) |
| @maplibre/maplibre-react-native (the map in the app, P3.30; with MapLibre Native, see "The map") | MIT (JavaScript dependencies MIT, ISC, BSD-2-Clause; MapLibre Native BSD-2-Clause) |
| pnpm, Turborepo | MIT |

### Separate services (run alongside, not linked)

| Component | Licence | Note |
|---|---|---|
| PostgreSQL | PostgreSQL License (permissive) | |
| PgBouncer | ISC | |
| Valkey | BSD-3-Clause | Chosen over Redis: Redis ≥ 7.4 was RSAL/SSPL only; Redis 8 adds AGPL-3.0 as an option, which would also work, but Valkey is permissive and community-governed |
| Zitadel | AGPL-3.0 (server, since v3); SDKs Apache-2.0 | Compatible. Keycloak (Apache-2.0) is the drop-in alternative via OIDC |
| Garage (object storage, self-host) | AGPL-3.0 | |
| SeaweedFS (alternative) | Apache-2.0 | |
| MinIO | AGPL-3.0 | **Not recommended:** community edition is source-only and in maintenance mode since late 2025 |
| Caddy | Apache-2.0 | |
| Versity S3 Gateway | Apache-2.0 | Only in the backup drill (development and CI): storage with object lock, which Garage lacks |
| pgBackRest | MIT | |
| rclone | MIT | |
| imgproxy | MIT | |
| ClamAV | GPL-2.0-only | Fine as a separate daemon (`clamd` over a socket). **Never link `libclamav`** into our code |
| ffmpeg, ffprobe | GPL-2.0-or-later as Debian builds it (LGPL-2.1-or-later parts) | In the worker's image, from the image's own distribution (P4.1): the worker starts them as programs with files as arguments. A training programme's large film is made again with its H.264 encoder (libx264, GPL-2.0-or-later, P3.38), in the same program. **Never link `libav*`** into our code, and never bundle them in the app |
| MediaMTX (streaming, self-host) | MIT | |
| OpenTelemetry Collector, Prometheus, Alertmanager | Apache-2.0 | The `observability` and `log-shipping` compose profiles (`infra/docker/observability`) |
| Grafana, Loki, Tempo | AGPL-3.0 | |
| GlitchTip (error tracking) | MIT | Preferred for self-hosting. Sentry *server* is FSL (not open source); Sentry *SDKs* are MIT and work with GlitchTip |

The operators' map tool runs `pmtiles` (go-pmtiles, BSD-3-Clause) as a program
of its own, fetched when it is needed (P3.30).

### Development and CI tools (not distributed)

SWC (`@swc/core`, `@swc/cli`: Apache-2.0, MIT), unplugin-swc (MIT), chokidar (MIT),
openapi-typescript (MIT), dependency-cruiser (MIT), `@axe-core/playwright` and axe-core (MPL-2.0, accessibility
checks), Lighthouse CI (Apache-2.0; run with `pnpm dlx`, not a workspace
dependency, ADR 0027),
Renovate (AGPL-3.0), OSV-Scanner (Apache-2.0), Trivy (Apache-2.0), k6 (AGPL-3.0), Weblate (GPL-3.0-or-later), CodeQL (free for
open-source repositories on GitHub; proprietary, CI use only). No licence
conflict.

### Commercial services (optional, behind provider interfaces)

Email providers, Stripe, Swish, Expo Push service (called over HTTPS
without its SDK, P1.7) / EAS Build, video providers
(api.video, Mux), eID brokers (Criipto, Signicat), Fortnox. These are used
through APIs; there is no licence conflict, and each has an open alternative or
can be switched off so self-hosters are never forced to use them.
(EAS Build is optional: the apps can be built locally or in CI with
open tooling.)

## Mobile app stores

Apple's App Store terms add usage restrictions that the FSF considers
incompatible with the (A)GPL. We solve this with an **additional permission**
under AGPL-3.0 section 7 (`LICENSE-APP-STORE-EXCEPTION.md`), which allows
distributing the client apps through app stores as long as the full source
stays freely available and the app shows where to get it.

### Effect on dependencies

The permission only covers code whose copyright holders granted it, which means
our own code. Third-party code keeps its own licence. Therefore:

- **Server-side and separate services: no effect.** They are not distributed
  through app stores. AGPL services such as Zitadel, Garage and Grafana are
  unaffected.
- **Web app: no effect.** It is not distributed through an app store.
- **Mobile app bundle: stricter rule.** Anything compiled into the iOS/Android
  apps must be under a licence that itself allows app-store distribution:
  MIT, ISC, BSD, Apache-2.0, Zlib, 0BSD, Unlicense, CC0, and MPL-2.0 (file-level
  copyleft; we publish our source anyway). **GPL, LGPL and AGPL third-party
  code is not allowed in `apps/mobile`** or in packages it bundles, because our
  exception cannot cover it.
- Every library in the mobile app (React Native, Expo SDK and modules, Expo
  Router, TanStack Query, react-native-mmkv, use-intl, our own packages) is
  MIT, Apache-2.0 or BSD; `pnpm licenses:check --mobile` checks the app's
  whole production dependency tree, and the app's About screen lists every
  package with its licence (`apps/mobile/src/licenses.json`, generated from
  the lockfile and kept current by CI).
- CI runs a separate, stricter licence check for the mobile bundle
  (`pnpm licenses:check --mobile`).

## Charts of accounts and data standards (P3.5, ADR 0063)

- **BAS** (Sweden, BAS-intressenternas Förening) and **NS 4102** (Norway,
  Standard Norge) are licensed works that may not be redistributed. The
  country packs' sports-club charts (`packages/country-packs/src/*/
  accounting.ts`) are **our own**: they follow the public account classes
  and numbering structure (class 1 assets, 2 equity and liabilities, 3
  income, 4–7 costs, 8 financial items and the result) with our own
  selection of accounts and our own names. Never copy account names,
  descriptions or other text from BAS or NS documents into this
  repository. A club that holds a licence imports its plan from a SIE file
  (`#KONTO`) or a CSV; it is stored as the club's data, not shipped.
- **SIE 4** is an open format published by SIE-Gruppen; we implement it
  from the public specification and ship no text from it.
- **The Riksbank's SWEA API** is open; its rates are fetched at run time
  and cached, not redistributed in the repository (tests use recorded
  responses, never the network).

## The map (P3.30, ADR 0089)

- **The data** is OpenStreetMap's, under the Open Database License (ODbL),
  made into a file by Protomaps. It is data in the service, not in this
  repository, so the allow list does not apply. Every map shows
  "© OpenStreetMap contributors" with a link. What clubs have entered is never
  put into the file. The map for development is generated and has no such data.
- **The outlines** of the countries (`packages/country-packs`) are made from
  Natural Earth, which is in the public domain.
- **The style** (`packages/shared/src/map-style.ts`) is our own, without
  anything from the styles that Protomaps publishes.
- **Fonts and symbols:** the labels are drawn in Figtree (OFL-1.1): on the web
  from the page's own font files, in the app from glyph files that
  `pnpm dev:map-glyphs` makes from the app's (`apps/api/src/modules/maps`).
  There are no symbols from anybody else.
- **The app:** MapLibre React Native is MIT. When the app is built it fetches
  MapLibre Native (BSD-2-Clause), 13.6.1 for Android and 6.31.0 for iOS. No
  licence check sees that library, since it is not an npm package, so its list
  (`LICENSES.core.md` in its source) was read by hand on 2026-12-28. Compiled
  into it are, besides MIT, ISC, BSD and Apache-2.0: Boost and three small
  libraries (BSL-1.0, the Boost licence, not the Business Source License),
  FreeType (FTL), HarfBuzz (MIT) and parts of ICU (its own, like MIT; missing
  in the list, seen in the build files). None is copyleft, and all may be in the app stores.
  BSL-1.0, FTL and ICU are not on the allow list: they are let through here,
  for this library alone. A new version of it means reading the list again and
  changing the version in `packages/config/scripts/write-licenses.ts`, which
  puts it on the app's About page.

## What the clubs share (P3.13, ADR 0078)

Exercises and session plans that a club shares with others are the club's own
works. They are data in the service, not part of the program: the allow list
above and the AGPL do not apply to them. The club chooses the terms each time
it shares:

- **CC BY 4.0** ("Fri att använda och ändra, ange upphovet", the default) and
  **CC BY-SA 4.0** ("ändringar delas lika"). Both let others copy, change and
  pass on with the credit kept, and neither can be taken back for what has
  been shared. What builds on CC BY-SA is shared as CC BY-SA.
- **View only** ("Får visas, inte kopieras"): all rights reserved. Others may
  read it in the service and put it in a plan, not copy it.

The credit is the club's name, with the title, the licence, a link and whether
it was changed. The server keeps the chain of credits and refuses what a
licence does not allow. Whoever shares confirms that the club has the right to
the text and pictures. The demo content is written for the seed.

## Contributor terms

**Decision: Developer Certificate of Origin (DCO).** There are no plans to
relicense. Every commit must be signed off (`git commit -s`), certifying the
[DCO](https://developercertificate.org/). Contributions are accepted under
AGPL-3.0-only together with the app-store permission. CI checks for sign-off.
