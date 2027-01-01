#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The server's own figures for the statistics in the console (P3.48, ADR 0109
# point 6; docs/operations/production.md, "Statistics"): how much the
# processors worked, the load, the memory, the disk, and the data in and out
# since the last time. Run by the host's update service
# (scripts/server-updates.sh run), about every five minutes, as the owner of
# the installation. Reads files that everybody on the host may read (/proc,
# df) and tells the database through the role that service already has
# (laganda_host: a function, no table). Opens no port, needs no secret, and
# gives no container anything.
set -euo pipefail

usage() {
  cat <<'EOF_USAGE'
Usage: scripts/host-figures.sh <command>

  scripts/host-figures.sh show     the figures now, as they would be sent (sends nothing)
  scripts/host-figures.sh report   send them, when the last ones are five minutes old
EOF_USAGE
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"

# The tests read other files (scripts/test-host-figures.sh).
PROC="${LAGANDA_PROC:-/proc}"
SYS="${LAGANDA_SYS:-/sys}"
state="$ROOT/.local"
last_file="$state/host-figures"
# The timer runs every minute or every five; a figure covers about five.
EVERY_SECONDS=270
# Older than this, and the last reading says nothing: start again.
OLDEST_SECONDS=3600

# The processors' time so far (all of it, and what was idle or waiting for a
# disk) and the bytes in and out of the machine's own network interfaces:
# "total idle in out". Bridges, containers' interfaces and the loopback are
# virtual (they are under /sys/devices/virtual/net) and are left out, or the
# traffic between the containers would be counted as the server's.
counters() {
  local cpu name rx tx in=0 out=0
  cpu="$(awk '$1 == "cpu" { t = 0; for (i = 2; i <= 9; i++) t += $i; print t, $5 + $6; exit }' "$PROC/stat")"
  [ -n "$cpu" ] || return 1
  while read -r name rx tx; do
    [[ "$name" =~ ^[A-Za-z0-9_.@-]+$ && "$rx" =~ ^[0-9]+$ && "$tx" =~ ^[0-9]+$ ]] || continue
    [ "$name" != lo ] && [ ! -e "$SYS/devices/virtual/net/$name" ] || continue
    in=$((in + rx)) out=$((out + tx))
  done < <(sed -e 's/:/ /' "$PROC/net/dev" | awk 'NR > 2 { print $1, $2, $10 }')
  echo "$cpu $in $out"
}

# The disk Docker keeps its data on: the database, the files and the images,
# unless somebody has moved a volume to another disk. "total free", in bytes.
disk() {
  local dir
  dir="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)" && [ -d "$dir" ] || dir=/
  df --block-size=1 --output=size,avail "$dir" | awk 'NR == 2 { print $1, $2 }'
}

# figures SECONDS TOTAL IDLE IN OUT: the JSON for ops.host_figures, where the
# four numbers are what has been added since the last reading.
figures() {
  local total free
  read -r total free <<<"$(disk)"
  jq -nc --argjson seconds "$1" --argjson ticks "$2" --argjson idle "$3" --argjson in "$4" --argjson out "$5" \
    --argjson load "$(awk '{ print $1 + 0 }' "$PROC/loadavg")" \
    --argjson cores "$(grep -c '^cpu[0-9]' "$PROC/stat")" \
    --argjson memory "$(awk '$1 == "MemTotal:" { print $2 * 1024 }' "$PROC/meminfo")" \
    --argjson available "$(awk '$1 == "MemAvailable:" { print $2 * 1024 }' "$PROC/meminfo")" \
    --argjson disk "${total:-null}" --argjson free "${free:-null}" '
    {seconds: $seconds,
     cpuPercent: (if $ticks > 0 then (($ticks - $idle) * 1000 / $ticks | round) / 10 else null end),
     load: $load, cores: $cores, memoryTotalBytes: $memory, memoryAvailableBytes: $available,
     diskTotalBytes: $disk, diskFreeBytes: $free, networkInBytes: $in, networkOutBytes: $out}'
}

# As in server-updates.sh: through the socket in the database's container, as
# the role without a password. The value reaches SQL quoted by psql.
send() {
  local name
  name="$(env_get POSTGRES_DB)"
  compose exec -T postgres psql --no-psqlrc --quiet --tuples-only --no-align \
    --set ON_ERROR_STOP=1 --set "figures=$1" --username laganda_host \
    --dbname "${name:-laganda}" <<<"SELECT ops.host_figures(:'figures');" >/dev/null 2>&1
}

# What has been added since the reading in the file, as "seconds total idle in
# out"; nothing when there is no reading to compare with, or the machine has
# started again since (its counters begin at nothing).
since_last() {
  local at="$1" total="$2" idle="$3" in="$4" out="$5" l_at l_total l_idle l_in l_out
  [ -s "$last_file" ] || return 0
  read -r l_at l_total l_idle l_in l_out <"$last_file"
  [[ "$l_at $l_total $l_idle $l_in $l_out" =~ ^[0-9]+(\ [0-9]+){4}$ ]] || return 0
  [ $((at - l_at)) -ge 1 ] && [ $((at - l_at)) -le "$OLDEST_SECONDS" ] || return 0
  [ "$total" -ge "$l_total" ] && [ "$idle" -ge "$l_idle" ] && [ "$in" -ge "$l_in" ] && [ "$out" -ge "$l_out" ] ||
    return 0
  echo "$((at - l_at)) $((total - l_total)) $((idle - l_idle)) $((in - l_in)) $((out - l_out))"
}

report() {
  local at now added l_at=0
  at="$(date +%s)"
  [ ! -s "$last_file" ] || read -r l_at _ <"$last_file"
  # Not yet; a clock that has gone backwards starts again.
  if [[ "$l_at" =~ ^[0-9]+$ ]] && [ "$at" -ge "$l_at" ] && [ $((at - l_at)) -lt "$EVERY_SECONDS" ]; then
    return 0
  fi
  now="$(counters)" || die "$PROC/stat cannot be read"
  # shellcheck disable=SC2086 # Five numbers, five arguments.
  added="$(since_last "$at" $now)"
  if [ -n "$added" ]; then
    # shellcheck disable=SC2086
    send "$(figures $added)" || {
      # The database is away, or older than the function: the next run covers this time too.
      warn "the server's figures were not taken (the database is away, or older than P3.48)"
      return 0
    }
  fi
  mkdir -p "$state"
  echo "$at $now" >"$last_file.new"
  mv "$last_file.new" "$last_file"
}

show() {
  local at now added
  at="$(date +%s)"
  now="$(counters)" || die "$PROC/stat cannot be read"
  # shellcheck disable=SC2086
  added="$(since_last "$at" $now)"
  # shellcheck disable=SC2086
  figures ${added:-1 0 0 0 0} | jq .
  [ -n "$added" ] || say "No earlier reading: the processor's share and the data in and out come with the next one"
}

case "${1:-}" in
  report) report ;;
  show) show ;;
  -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
