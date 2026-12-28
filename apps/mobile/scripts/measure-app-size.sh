#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# How large the app is, and how much of it the map library is (ADR 0089):
#   apps/mobile/scripts/measure-app-size.sh <app.apk> [<another.apk>]
# With two (this build and one from before a change) the difference as well.
# "Packed" is about what a phone downloads from the store; a phone gets the
# native code of its own processor only, as this build has of the emulator's.
set -euo pipefail

mb() { awk -v bytes="$1" 'BEGIN { printf "%.2f MB", bytes / 1000000 }'; }
packed() { unzip -p "$1" "$2" | gzip -6 | wc -c; }
# The whole file, each entry packed as a store does (native code lies unpacked in it).
download() {
  local dir
  dir="$(mktemp -d)"
  unzip -qq -o "$1" -d "$dir"
  tar -C "$dir" -cf - . | gzip -6 | wc -c
  find "$dir" -mindepth 1 -delete
  rmdir "$dir"
}

apk="${1:?the app (apk)}"
[ -f "$apk" ] || { echo "error: no such file: $apk" >&2; exit 1; }
total="$(download "$apk")"
echo "App: $(mb "$(stat -c %s "$apk")") as a file, about $(mb "$total") packed"

libraries="$(unzip -Z1 "$apk" | grep '/libmaplibre\.so$' || true)"
[ -n "$libraries" ] || echo "The map library's native code: none"
for library in $libraries; do
  echo "The map library's native code, $(cut -d/ -f2 <<<"$library"): $(mb "$(unzip -p "$apk" "$library" | wc -c)"), $(mb "$(packed "$apk" "$library")") packed"
done
# Its Java classes, where the Android tools are installed.
analyzer="${ANDROID_HOME:-/nonexistent}/cmdline-tools/latest/bin/apkanalyzer"
if [ -x "$analyzer" ]; then
  classes="$("$analyzer" dex packages --defined-only "$apk" |
    awk '$1 == "P" && $NF == "org.maplibre" { print $5 }')"
  echo "The map library's classes: $(mb "${classes:-0}")"
fi

if [ -n "${2:-}" ]; then
  before="$(download "$2")"
  echo "Against $(basename "$2"): $(mb $((total - before))) more, packed"
fi
