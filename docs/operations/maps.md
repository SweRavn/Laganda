# The map

Places can be shown on a map of our own (ADR 0089): one file, cut out of the
map that Protomaps makes from OpenStreetMap every day, in the installation's
own object storage. Nothing about who looks at a map leaves the server. The map
is optional: without a file, places have their address, directions and a link
to OpenStreetMap, and nothing says that something is missing.

## Fetch the file, and renew it
```bash
docker compose ... run --rm tools ops:maps fetch --dry-run    # only says how large it would be
docker compose ... run --rm tools ops:maps fetch
docker compose ... run --rm tools ops:maps status
```

From a checkout: `pnpm ops:maps fetch`. It

1. finds the newest published map and cuts our countries out of it, without
   fetching the rest (the whole world is about 120 GB),
2. checks that the file is whole and has streets where it should,
3. puts it in object storage beside the one that is served,
4. switches. Those who look at a map go on with the old file, which stays until
   the renewal after this one.

If anything fails, the old file goes on being served. Renew a few times a year,
or when a new hall is missing from the map.

| Option | Default | |
|---|---|---|
| `--countries` | `SE,NO` | the country packs with an area (`packages/country-packs/src/*/map-area.ts`) |
| `--bbox` | | west,south,east,north in degrees, instead of countries: `--bbox 11.7,58.2,12.2,58.5` |
| `--max-zoom` | 15 | the most detailed level in the file; each level less halves it (ADR 0089 has the sizes) |
| `--source` | the newest | another published file, or one that is already on the machine |
| `--work-dir` | the system's | where the file is made before it is uploaded |

**Room.** The file is on the disk once while it is made, and storage holds two
after the first renewal. For Sweden and Norway at zoom 15 that is 6 GB while it
is made and 12 GB in storage. A club of its own needs only its part of the
country: 30 × 33 km around a town is 12 MB.

**The network.** The machine must reach `build.protomaps.com`, and `github.com`
with its download host for the `pmtiles` program, whose checksum is checked.
Without a way out: cut the file on another machine and name it in `--source`;
`PMTILES_BIN` names a program that is already installed.

## How it is served
The browser reads pieces of the file at `/maps/files/<name>` on the web app's
host (the app on the API's). Caddy fetches them from Garage's web port, which
is not published and answers only for the bucket `S3_BUCKET_MAPS`
(`garage:setup`, or `ops:maps fetch`, makes the bucket and opens it).

- No cookie and no address go further than Caddy, and no request for the map is
  logged. An error is logged without the path and the range.
- Only files named `map-….pmtiles` are reachable, never the bucket's list.
- Another proxy than ours needs the same: range requests to that path, no
  cookies, no access log. Another object storage than Garage needs a bucket
  that the proxy, and only the proxy, may read.

The app reads the same path on the API's host. MapLibre in the app cannot use
the phone's typefaces, so the API also serves the map's letters
(`/api/v1/maps/glyphs/…`). They are part of the API and need nothing from you.

`GET /api/v1/maps/current` says which file is served. The API and the web app
keep the answer for about a minute, so a new file is used within two.

The bucket is not backed up: fetch the file again.

## An installation from before the map
`scripts/deploy.sh` restarts Garage once, since its configuration has a new
port. Then run `ops:maps fetch`. If it says that Garage cannot be reached, run
`garage:setup` first.

In development the containers from before need `pnpm dev:down` and
`pnpm dev:services` once.

## Development and CI
```bash
pnpm ops:maps invented
```

makes a small map (0.2 MB) around the demo clubs' places. **Its streets, houses
and lake do not exist.** It is made by `packages/ops/src/maps/invented.ts`, has
nothing from OpenStreetMap and never replaces a real map. It is generated each
time and not in the repository.

The letters of the app's map are made from the app's typeface with
`pnpm dev:map-glyphs`, needed only when the font file changes. A test fails when
they differ.

To see the map in the app on an emulator: `pnpm ops:maps invented`, then an
activity at one of the demo clubs' halls and "Visa karta" (Maestro:
`apps/mobile/maestro/48-place-map.yaml`). An app built before the map says that
it could not be shown; build it again.

## The licence
The data is OpenStreetMap's, under the Open Database License. Every map shows
"© OpenStreetMap contributors" with a link; do not remove it. Never point the
map at OpenStreetMap's own tile servers: their policy forbids it.
