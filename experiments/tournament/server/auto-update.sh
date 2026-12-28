#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The server for the small apps updates itself (P3.26 part E, ADR 0084; README.md,
# "Updating by itself"): when something under experiments/ has changed on main
# and all of that commit's checks on GitHub are green, it is fetched, built and
# started. One that does not answer is replaced by the one before. The volumes
# are never touched. No open port and no secret.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: experiments/tournament/server/auto-update.sh <command>

  sudo .../auto-update.sh on       look every ten minutes
  sudo .../auto-update.sh off
  .../auto-update.sh status
  .../auto-update.sh hold | release
                 update nothing until released; release also tries again a
                 version that failed
  .../auto-update.sh run           what the timer runs
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
# shellcheck source=../../../scripts/lib/github-checks.sh
. "$root/scripts/lib/github-checks.sh"
repository="${LAGANDA_REPOSITORY:-SweRavn/Laganda}"
units=/etc/systemd/system
state="$root/.local"
hold_file="$state/tournament-hold"
failed_file="$state/tournament-failed"
log="$state/tournament-updates.log"

say() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}
compose() { docker compose --project-directory "$here" --file "$here/compose.yml" "$@"; }
# time, from, to, how it went, why
record() {
  printf '%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${1:0:12}" "${2:0:12}" "$3" "${4:-}" >>"$log"
  say "$3: ${2:0:12} ${4:-}"
}

# Where the data is: the project's name and its volumes. A version that moves
# them would start empty, so that is done by hand.
storage() { compose config --format json | jq -c '[.name, (.volumes // {} | map_values(.name))]'; }

# The services that this machine runs: without Caddy where another one has the
# ports (README.md).
start() {
  compose up --detach --build "${services[@]}" || return 1
  # Caddy reads its file only when it starts.
  if [[ " ${services[*]} " = *" caddy "* ]] &&
    ! git diff --quiet "$before" "$head" -- experiments/tournament/server/Caddyfile; then
    compose up --detach --no-deps --force-recreate caddy || return 1
  fi
}
# Does the server answer, for up to a minute?
answers() {
  local deadline=$((SECONDS + ${TOURNAMENT_READY_TIMEOUT:-60})) address
  address="$(compose port tournament 8080)" || return 1
  until curl --fail --silent --max-time 5 --output /dev/null "http://$address/healthz"; do
    [ "$SECONDS" -lt "$deadline" ] || return 1
    sleep 2
  done
}
give_up() {
  echo "$head" >>"$failed_file"
  record "$before" "$head" "$1" "$2"
}

update() {
  local stored
  [ ! -e "$hold_file" ] || return 0
  git fetch --quiet origin main || {
    warn "git fetch failed: later"
    return 0
  }
  before="$(git rev-parse HEAD)" head="$(git rev-parse origin/main)"
  if git diff --quiet "$before" "$head" -- experiments || grep -qsx "$head" "$failed_file"; then return 0; fi
  [ "$(git symbolic-ref --quiet --short HEAD)" = main ] || die "the checkout is not on the branch main"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "the checkout has local changes (git status)"
  checks_green "$repository" "$head" || return 0

  mapfile -t services < <(compose ps --all --services)
  [ "${#services[@]}" -gt 0 ] || die "nothing runs here: start it once (README.md)"
  stored="$(storage)"
  git merge --quiet --ff-only "$head" || die "main has gone another way than the checkout"
  if [ "$(storage)" != "$stored" ]; then
    git reset --quiet --keep "$before"
    give_up failed "it moves the data: update by hand"
    return 0
  fi
  if start && answers; then
    record "$before" "$head" ok
    return 0
  fi
  warn "${head:0:12} does not answer: going back to ${before:0:12}"
  compose logs --no-color --tail 50 "${services[@]}" >&2 || true
  git reset --quiet --keep "$before"
  if start && answers; then
    give_up rolled_back "it did not answer; the one before runs again"
  else
    give_up failed "it did not answer, nor does the one before: look at the server"
  fi
  return 1
}

main() {
  local owner name lock
  case "${1:-}" in
    on)
      [ "$(id -u)" = 0 ] || die "run it with sudo"
      command -v jq >/dev/null || die "jq is not installed"
      owner="$(stat --format %U "$here/compose.yml")"
      [ "$owner" = root ] || grep -qw docker <<<"$(id -nG "$owner")" || die "$owner may not use Docker (group docker)"
      install -d -o "$owner" "$state"
      for name in laganda-tournament-update.service laganda-tournament-update.timer; do
        sed -e "s|@USER@|$owner|g" -e "s|@DIR@|$here|g" "$here/$name" >"$units/$name"
      done
      systemctl daemon-reload
      systemctl enable --now laganda-tournament-update.timer
      say "On: looks every ten minutes"
      ;;
    off)
      [ "$(id -u)" = 0 ] || die "run it with sudo"
      systemctl disable --now laganda-tournament-update.timer
      say "Off. Update by hand: README.md"
      ;;
    status)
      [ ! -e "$hold_file" ] || say "On hold (auto-update.sh release)"
      say "Runs $(git -C "$root" log -1 --format='%h %cs')"
      systemctl list-timers --all laganda-tournament-update.timer --no-pager || true
      [ ! -s "$log" ] || tail -n 5 "$log"
      ;;
    hold)
      mkdir -p "$state"
      touch "$hold_file"
      say "On hold"
      ;;
    release)
      rm -f "$hold_file" "$failed_file"
      say "Released"
      ;;
    run)
      cd "$root"
      mkdir -p "$state"
      exec {lock}>>"$state/tournament-update.lock"
      flock --nonblock "$lock" || exit 0
      update
      ;;
    -h | --help) usage ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
}

# Read to the end before it starts: an update replaces this file while it runs.
main "$@"
exit
