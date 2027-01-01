#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Turns on, once on each server, what scripts/server-updates.sh may do for the
# console besides new versions (P3.26 part E2, ADR 0084; docs/operations/
# production.md, "The rest of the server from the web").
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/server-maintenance.sh <command>

  sudo scripts/server-maintenance.sh on [--services-only]
                 the console may ask for: the services' security updates now,
                 the weekly run on and off, a hold; and, unless --services-only,
                 the updates of Ubuntu's or Debian's packages and a restart of
                 this machine. Run it again when `status` says that root's part
                 is outdated. Needs scripts/server-updates.sh on
  sudo scripts/server-maintenance.sh off
                 nothing of it any more; new versions as before
  scripts/server-maintenance.sh status
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
# shellcheck source=lib/server-maintenance.sh
. "$here/lib/server-maintenance.sh"
sudoers="$SYSROOT/etc/sudoers.d/laganda-host"

remove_root_part() {
  rm -f "$sudoers" "$HOST_UNITS/$OS_UPGRADE" "$HOST_UNITS/$OS_RESTART" \
    "$HOST_CODE/os-upgrade" "$HOST_CODE/os-restart" "$HOST_CODE/docker.pref"
  [ ! -d "$HOST_CODE" ] || rmdir "$HOST_CODE"
}

# Everything that runs as root is copied to where only root can write: the
# checkout belongs to the installation's owner, and updates change it.
install_root_part() {
  local owner="$1" tmp
  [[ "$owner" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "the owner's name ($owner) cannot be written in sudoers"
  command -v sudo >/dev/null && command -v visudo >/dev/null || die "sudo is not installed: apt-get install sudo"
  install -d -m 0755 "$HOST_CODE"
  install -m 0755 "$ROOT/infra/host/os-upgrade" "$ROOT/infra/host/os-restart" "$HOST_CODE/"
  install -m 0644 "$ROOT/infra/host/docker.pref" "$HOST_CODE/"
  install -m 0644 "$ROOT/infra/systemd/$OS_UPGRADE" "$ROOT/infra/systemd/$OS_RESTART" "$HOST_UNITS/"
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# Installed by Laganda's scripts/server-maintenance.sh (ADR 0084): start these
# two services, by name, and nothing else.
$owner ALL=(root) NOPASSWD: /usr/bin/systemctl start --no-block $OS_UPGRADE, /usr/bin/systemctl start --no-block $OS_RESTART
EOF
  visudo --check --quiet --file="$tmp" || {
    rm -f "$tmp"
    die "the sudoers file is not valid: nothing may be started as root"
  }
  install -m 0440 "$tmp" "$sudoers"
  rm -f "$tmp"
}

turn_on() {
  local owner services_only=false name database
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --services-only) services_only=true ;;
      *) usage >&2 && die "unknown option $1" ;;
    esac
    shift
  done
  [ "$(id -u)" = 0 ] || die "run it with sudo"
  [ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
  unit_enabled laganda-server-updates.timer ||
    die "turn on the updates from the console first: sudo scripts/server-updates.sh on"
  for name in jq cosign; do
    command -v "$name" >/dev/null || die "$name is not installed"
  done
  database="$(env_get POSTGRES_DB)"
  compose exec -T postgres psql --no-psqlrc --quiet --username laganda_host --dbname "${database:-laganda}" \
    --set ON_ERROR_STOP=1 --command "SELECT 1 FROM ops.host_work();" >/dev/null ||
    die "$(env_get LAGANDA_VERSION) is older than this function: update first"
  owner="$(stat --format %U "$ENV_FILE")"
  if [ "$services_only" = true ] || ! command -v apt-get >/dev/null; then
    remove_root_part
  else
    install_root_part "$owner"
  fi
  systemctl daemon-reload
  install -d -o "$owner" "$ROOT/.local"
  install -m 0644 -o "$owner" /dev/null "$maintenance_file"
  rm -f "$machine_file"
  say "On: $([ "$(root_part)" = off ] && echo "the services" || echo "the services, and this machine's packages and restart")"
  unit_enabled laganda-refresh.timer ||
    warn "there is no weekly run to turn on and off: sudo scripts/auto-updates.sh on"
  [ -s "$ROOT/.local/updates-ping-url" ] ||
    warn "nobody outside this server notices when its updates stop: whoever takes over the console can hide that they have stopped them. Give an address: sudo scripts/auto-updates.sh on --ping-url https://..."
}

command="${1:-}"
[ "$#" -eq 0 ] || shift
case "$command" in
  on) turn_on "$@" ;;
  off)
    [ "$(id -u)" = 0 ] || die "run it with sudo"
    rm -f "$maintenance_file"
    remove_root_part
    systemctl daemon-reload
    say "Off. By hand: scripts/refresh.sh, apt upgrade"
    [ ! -e "$weekly_off_file" ] ||
      warn "the weekly run is turned off in the console: sudo scripts/auto-updates.sh on"
    [ "$(hold_state)" != console ] || warn "the console has put updates on hold: scripts/server-updates.sh release"
    ;;
  status)
    say "From the console: $([ -e "$maintenance_file" ] && echo on || echo off)"
    say "Root's part (packages and restart): $(root_part)"
    say "Weekly run: $(weekly_state); hold: $(hold_state)"
    blockers="$(restart_blockers | xargs)"
    say "A restart: $(restart_state)${blockers:+; not from the console: $blockers}"
    jq -r '.packages // empty | "==> Packages that wait: \(.waiting), \(.security) for security; Docker, by hand: \(.docker)"' \
      "$machine_file" 2>/dev/null || true
    work_done_json | jq -r '.[] | "\(.finishedAt)  \(.kind)  \(.result)  \(.detail)"' || true
    ;;
  -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
