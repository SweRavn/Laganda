#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of scripts/host-figures.sh (P3.48) with a made-up /proc and /sys in a
# temporary directory and fakes of docker and df. Touches no installation.
#   scripts/test-host-figures.sh
set -euo pipefail

source_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export FAKE="$work/fake" LAGANDA_ROOT="$work/root" LAGANDA_PROC="$work/proc" LAGANDA_SYS="$work/sys"
unset LAGANDA_ENV_FILE
mkdir -p "$FAKE" "$work/bin" "$LAGANDA_ROOT" "$LAGANDA_PROC/net" "$LAGANDA_SYS/devices/virtual/net"
printf 'LAGANDA_VERSION=v1.0.0\nPOSTGRES_DB=club\n' >"$LAGANDA_ROOT/.env"

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'FAILED: %s\n' "$*" >&2
  cat "$work/output" >&2 2>/dev/null || true
  exit 1
}
is() { [ "$2" = "$3" ] || die "$1: expected \"$2\", got \"$3\""; }

# Only the role with a function and no table, and only that function.
cat >"$work/bin/docker" <<'EOF_FAKE'
#!/usr/bin/env bash
all=" $* "
case "$all" in
  " info "*) echo "$FAKE" ;;
  *" psql "*)
    [ ! -e "$FAKE/database-away" ] || exit 1
    case "$all" in *" --username laganda_host --dbname club "*) ;; *) exit 9 ;; esac
    [ "$(cat)" = "SELECT ops.host_figures(:'figures');" ] || exit 9
    while [ "$#" -gt 0 ]; do
      if [ "$1" = --set ] && [ "${2%%=*}" = figures ]; then printf '%s\n' "${2#*=}" >>"$FAKE/sent"; fi
      shift
    done
    ;;
  *) echo "docker: not expected:$all" >&2 && exit 9 ;;
esac
EOF_FAKE
cat >"$work/bin/df" <<'EOF_FAKE'
#!/usr/bin/env bash
printf '1B-blocks Avail\n%s\n' "200000000000 50000000000"
EOF_FAKE
chmod +x "$work/bin"/*
export PATH="$work/bin:$PATH"

# machine USER IDLE IOWAIT RX TX: four processors, a network card, and what is
# virtual: the loopback, Docker's bridge and a container's interface.
machine() {
  {
    echo "cpu  $1 0 0 $2 $3 0 0 0 0 0"
    for n in 0 1 2 3; do echo "cpu$n 1 0 0 1 0 0 0 0 0 0"; done
    echo "intr 1"
  } >"$LAGANDA_PROC/stat"
  echo "1.50 1.00 0.50 2/300 1234" >"$LAGANDA_PROC/loadavg"
  printf 'MemTotal:       16000000 kB\nMemFree:         1000000 kB\nMemAvailable:    6000000 kB\n' \
    >"$LAGANDA_PROC/meminfo"
  {
    echo "Inter-|   Receive                                                |  Transmit"
    echo " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed"
    echo "    lo: 999999 1 0 0 0 0 0 0 999999 1 0 0 0 0 0 0"
    echo "  eth0: $4 1 0 0 0 0 0 0 $5 1 0 0 0 0 0 0"
    echo "docker0: 777777 1 0 0 0 0 0 0 777777 1 0 0 0 0 0 0"
    echo "veth1a2b@if2: 555555 1 0 0 0 0 0 0 555555 1 0 0 0 0 0 0"
  } >"$LAGANDA_PROC/net/dev"
}
mkdir -p "$LAGANDA_SYS/devices/virtual/net/docker0" "$LAGANDA_SYS/devices/virtual/net/veth1a2b@if2" \
  "$LAGANDA_SYS/devices/virtual/net/lo"
last="$LAGANDA_ROOT/.local/host-figures"
report() { bash "$source_root/scripts/host-figures.sh" report >"$work/output" 2>&1 || die "report failed"; }
# A second or two can pass between making the last reading older and the report.
about() { [ "$3" -ge "$2" ] && [ "$3" -le "$(($2 + 5))" ] || die "$1: expected about $2, got \"$3\""; }
sent() { jq -r "$1" < <(tail -n 1 "$FAKE/sent"); }
# As if the last reading were this many seconds old.
age() {
  local at rest
  read -r at rest <"$last"
  echo "$((at - $1)) $rest" >"$last"
}

say "The first reading has nothing to compare with: nothing is sent"
machine 1000 9000 0 5000 7000
report
[ ! -e "$FAKE/sent" ] || die "figures were sent without an earlier reading"
is "what is remembered" "10000 9000 5000 7000" "$(cut -d ' ' -f 2- "$last")"

say "A minute later: not yet"
machine 1100 9100 0 6000 8000
age 60 && report
[ ! -e "$FAKE/sent" ] || die "figures were sent after a minute"

say "Five minutes later: what was added since the first reading"
machine 1300 9500 200 9000 17000
age 240 && report
about seconds 300 "$(sent .seconds)"
# 1000 ticks more, of which 500 idle and 200 waiting for the disk.
is "the processors' share" 30 "$(sent .cpuPercent)"
is load 1.5 "$(sent .load)"
is cores 4 "$(sent .cores)"
is memory "16384000000 6144000000" "$(sent '"\(.memoryTotalBytes) \(.memoryAvailableBytes)"')"
is disk "200000000000 50000000000" "$(sent '"\(.diskTotalBytes) \(.diskFreeBytes)"')"
is "data in and out, the network card only" "4000 10000" "$(sent '"\(.networkInBytes) \(.networkOutBytes)"')"
is "only numbers are sent" "number" "$(sent '[.[] | type] | unique | join(",")')"

say "The database is away: the next figures cover that time too"
machine 1400 9900 200 9500 17500
age 300 && touch "$FAKE/database-away" && report
grep -q "were not taken" "$work/output" || die "no warning"
is "nothing more was sent" 1 "$(wc -l <"$FAKE/sent")"
rm "$FAKE/database-away"
machine 1500 10300 200 10000 18000
age 300 && report
about seconds 600 "$(sent .seconds)"
is "data in" 1000 "$(sent .networkInBytes)"

say "The machine has started again: its counters begin at nothing, and nothing is sent"
machine 10 90 0 100 100
age 300 && report
is "nothing more was sent" 2 "$(wc -l <"$FAKE/sent")"
machine 110 390 0 1100 2100
age 300 && report
about "the time since it started" 300 "$(sent .seconds)"
is "what was added since" "25 1000 2000" \
  "$(sent '"\(.cpuPercent) \(.networkInBytes) \(.networkOutBytes)"')"

say "A reading that somebody has written over is not believed"
echo "1; rm -rf / 2 3 4" >"$last"
machine 210 690 0 2100 4100
report
is "nothing more was sent" 3 "$(wc -l <"$FAKE/sent")"

say "show sends nothing"
bash "$source_root/scripts/host-figures.sh" show >"$work/output" 2>&1 || die "show failed"
is "nothing more was sent" 3 "$(wc -l <"$FAKE/sent")"
grep -q '"cores": 4' "$work/output" || die "show printed no figures"

say "All passed"
