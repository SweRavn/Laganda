# SPDX-License-Identifier: AGPL-3.0-only
# shellcheck shell=bash
# The rest of the server from the console (P3.26 part E2, ADR 0084): the
# services' security fixes, the weekly run, the hold, the machine's packages and
# its restart. Sourced by scripts/server-updates.sh, whose timer runs maintain()
# first, and by scripts/server-maintenance.sh, which turns it on. The console's
# word is a name from a fixed list and nothing else; everything is checked here.
# This runs as the installation's owner. Two things need root: they are units of
# their own, started by name (infra/host, infra/systemd/laganda-os-*.service).

# Another root in the tests.
SYSROOT="${LAGANDA_SYSROOT:-}"
HOST_CODE="$SYSROOT/usr/local/lib/laganda-host"
HOST_STATE="$SYSROOT/var/lib/laganda-host"
HOST_UNITS="$SYSROOT/etc/systemd/system"
OS_UPGRADE=laganda-os-upgrade.service
OS_RESTART=laganda-os-restart.service

maintenance_file="$ROOT/.local/console-maintenance" # It is turned on.
weekly_off_file="$ROOT/.local/weekly-updates-off"
machine_hold_file="$ROOT/.local/hold-updates"
work_file="$ROOT/.local/console-work" # <request> <action> <since> <boot>
work_done_file="$ROOT/.local/console-work-started"
machine_file="$ROOT/.local/machine.json"

WORK='^(refresh|weekly_on|weekly_off|hold|release|os_install|restart)$'
WORK_A_DAY=3
MACHINE_LOOK_SECONDS=900
RESTART_UPTIME=1800
# What a test shortens.
WAIT_STEP="${LAGANDA_WAIT_STEP:-5}"
HEALTH_SECONDS="${LAGANDA_HEALTH_SECONDS:-600}"

iso() { date -u --date "$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null; }
boot_id() { cat "$SYSROOT/proc/sys/kernel/random/boot_id"; }
booted_at() { awk '$1 == "btime" { print $2 }' "$SYSROOT/proc/stat"; }
unit_is() { [ "$(systemctl is-active "$1" 2>/dev/null || true)" = "$2" ]; }
unit_enabled() { [ "$(systemctl is-enabled "$1" 2>/dev/null || true)" = enabled ]; }
# The only two commands that reach root, word for word as in
# /etc/sudoers.d/laganda-host.
start_as_root() { sudo -n /usr/bin/systemctl start --no-block "$1"; }

# --- What the console is told about the machine ------------------------------------------------

# A hold that somebody has set on the server itself is not the console's to end.
hold_state() {
  if [ ! -e "$machine_hold_file" ]; then
    echo off
  elif [ "$(head -c 20 "$machine_hold_file")" = console ]; then
    echo console
  else
    echo host
  fi
}
weekly_state() {
  if ! unit_enabled laganda-refresh.timer; then
    echo not_installed
  elif [ -e "$weekly_off_file" ]; then
    echo off
  else
    echo on
  fi
}
weekly_next() {
  iso "$(TZ=UTC systemctl show laganda-refresh.timer --property NextElapseUSecRealtime --value 2>/dev/null)" || true
}
# Another update or a backup, by hand too. Does not take the lock to find out.
busy_with() {
  local inode
  if inode="$(stat --format %i "$ROOT/.local/deploy.lock" 2>/dev/null)" &&
    grep -q "FLOCK .*:$inode " /proc/locks; then
    echo update
  elif os_work_running; then
    echo update
  elif backup_running; then
    echo backup
  fi
}

# off, on, or outdated: root's copies are not those of the version that runs.
root_part() {
  local unit state=on
  [ -x "$HOST_CODE/os-upgrade" ] && [ -e "$HOST_UNITS/$OS_UPGRADE" ] || {
    echo off
    return 0
  }
  cmp -s "$ROOT/infra/host/os-upgrade" "$HOST_CODE/os-upgrade" &&
    cmp -s "$ROOT/infra/host/os-restart" "$HOST_CODE/os-restart" &&
    cmp -s "$ROOT/infra/host/docker.pref" "$HOST_CODE/docker.pref" || state=outdated
  for unit in "$OS_UPGRADE" "$OS_RESTART"; do
    cmp -s "$ROOT/infra/systemd/$unit" "$HOST_UNITS/$unit" || state=outdated
  done
  echo "$state"
}

# What waits, from the lists the machine has. A simulation: changes nothing, and
# needs no root.
packages_json() {
  local plan lists
  plan="$(LC_ALL=C timeout 120 nice apt-get --simulate --with-new-pkgs upgrade 2>/dev/null)" || {
    echo null
    return 0
  }
  lists="$(stat --format %Y "$SYSROOT/var/lib/apt/lists" "$HOST_STATE/lists" \
    "$SYSROOT/var/lib/apt/periodic/update-success-stamp" 2>/dev/null | sort -n | tail -n 1)"
  awk -v lists="$lists" '
    /^Inst / {
      if ($2 ~ /^(docker|containerd|runc)/) { docker++; next }
      waiting++
      sub(/^[^(]*/, "")
      if (/-[Ss]ecurity/) security++
    }
    match($0, /and [0-9]+ not upgraded/) { split(substr($0, RSTART), word, " "); kept = word[2] }
    END { printf "%d %d %d %d %s\n", waiting, security, docker, kept, lists }' <<<"$plan" |
    jq -Rc 'split(" ") | {waiting: (.[0] | tonumber), security: (.[1] | tonumber), docker: (.[2] | tonumber),
      keptBack: (.[3] | tonumber), listsAt: (if (.[4] // "") == "" then null else (.[4] | tonumber | todate) end)}'
}

# When packages were last installed, whoever did it. The log is written in the
# machine's own time.
last_installed() {
  local log="$SYSROOT/var/log/apt/history.log" last
  last="$({ gzip -dcf "$log.1.gz" "$log" 2>/dev/null || true; } | awk '
    /^Start-Date:/ { changed = 0 }
    /^(Upgrade|Install):/ { changed = 1 }
    /^End-Date:/ && changed { last = $2 " " $3 }
    END { print last }')"
  [ -z "$last" ] || iso "$last" || true
}

# needed: the system says so. advised: packages from the console came after the
# machine started, and what runs may still use the ones before.
restart_state() {
  local last
  if [ -e "$SYSROOT/run/reboot-required" ]; then
    echo needed
    return 0
  fi
  last="$(awk -F '\t' '$2 == "os_install" && $7 ~ /^[1-9][0-9]* packages/ { t = $1 } END { print t }' \
    "$DEPLOY_LOG" 2>/dev/null || true)"
  if [ -n "$last" ] && [ "$(date --date "$last" +%s)" -gt "$(booted_at)" ]; then echo advised; else echo no; fi
}

# Why the services would not come back by themselves after a restart.
restart_blockers() {
  local containers policies
  unit_enabled docker.service || echo docker_not_enabled
  unit_enabled laganda-server-updates.timer || echo service_not_enabled
  containers="$(compose ps --quiet 2>/dev/null)" || containers=""
  # shellcheck disable=SC2086 # a list of IDs
  if [ -z "$containers" ] ||
    ! policies="$(docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' $containers 2>/dev/null)" ||
    grep -Evqx 'always|unless-stopped' <<<"$policies"; then
    echo containers_not_restarting
  fi
  [ -z "$(dpkg --audit 2>/dev/null)" ] || echo packages_unfinished
}

# What the machine does by itself (unattended-upgrades): VALUE of a setting.
apt_setting() { apt-config dump 2>/dev/null | sed -n "s/^$1 \"\\(.*\\)\";\$/\\1/p" | tail -n 1; }
by_itself_json() {
  local installs=false restarts=false at
  if command -v unattended-upgrade >/dev/null && [[ "$(apt_setting APT::Periodic::Unattended-Upgrade)" =~ ^[1-9] ]]; then
    installs=true
    [ "$(apt_setting Unattended-Upgrade::Automatic-Reboot)" != true ] || restarts=true
  fi
  at="$(apt_setting Unattended-Upgrade::Automatic-Reboot-Time)"
  [[ "$at" =~ ^[0-2][0-9]:[0-5][0-9]$ ]] || at=""
  jq -nc --argjson installs "$installs" --argjson restarts "$restarts" --arg at "$at" \
    '{installs: $installs, restarts: $restarts, restartsAt: (if $restarts and $at != "" then $at else null end)}'
}

# null on a machine without apt. Takes a second or two: kept for a quarter of an hour.
system_json() {
  command -v apt-get >/dev/null && command -v dpkg >/dev/null || {
    echo null
    return 0
  }
  jq -nc --arg name "$(sed -n 's/^PRETTY_NAME="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$SYSROOT/etc/os-release" | head -c 80)" \
    --arg root "$(root_part)" --argjson packages "$(packages_json)" --arg restart "$(restart_state)" \
    --arg installed "$(last_installed)" --arg booted "$(iso "@$(booted_at)")" \
    --argjson itself "$(by_itself_json)" --arg blockers "$(restart_blockers)" '
    def or_null: if . == "" then null else . end;
    {name: $name, part: $root, packages: $packages, restart: $restart, lastInstalledAt: ($installed | or_null),
     bootedAt: $booted, byItself: $itself, restartBlockers: ($blockers | split("\n") | map(select(. != "")))}'
}

# How the latest work went, from deployments.log: the weekly runs too, and what
# somebody started by hand. A line that a power failure has torn is left out: the
# database would refuse the whole report for it.
work_done_json() {
  { tr -d '\000' <"$DEPLOY_LOG"; } 2>/dev/null |
    awk -F '\t' '$2 ~ /^(refresh|weekly_on|weekly_off|hold|release|os_install|restart)$/' |
    tail -n 10 | jq -Rnc '
    [inputs | split("\t") | select(length >= 6)
     | {kind: .[1], finishedAt: .[0], version: .[3], result: .[5], detail: (.[6] // "")[:300]}
     | select((.finishedAt | test("^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$"))
         and (.version | test("^[0-9A-Za-z.-]{1,60}$")) and (.result | IN("ok", "rolled_back", "failed")))]'
}

look_at_machine() {
  local system
  system="$(system_json)" && [ -n "$system" ] || return 1
  printf '%s\n' "$system" >"$machine_file.new" && mv "$machine_file.new" "$machine_file"
}
report_machine() {
  local on=false
  [ ! -e "$maintenance_file" ] || on=true
  if [ ! -s "$machine_file" ] ||
    [ $(($(now) - $(stat --format %Y "$machine_file"))) -ge "$MACHINE_LOOK_SECONDS" ]; then
    look_at_machine || warn "the machine could not be looked at"
  fi
  host_sql "SELECT ops.host_machine_report(:'report');" report "$(jq -nc --argjson on "$on" \
    --arg hold "$(hold_state)" --arg weekly "$(weekly_state)" --arg next "$(weekly_next)" --arg busy "$(busy_with)" \
    --argjson system "$(cat "$machine_file" 2>/dev/null || echo null)" --argjson updates "$(work_done_json)" '
    def or_null: if . == "" then null else . end;
    {turnedOn: $on, hold: $hold, weekly: $weekly, weeklyNextAt: ($next | or_null), busy: ($busy | or_null),
     system: $system, updates: $updates}')" >/dev/null
}

# --- Work that an operator has asked for ----------------------------------------------------------

# Why ACTION is not done; nothing when it may be.
work_refusal() {
  local action="$1" since
  if [ ! -e "$maintenance_file" ]; then
    echo turned_off
    return 0
  fi
  case "$action" in
    hold) return 0 ;;
    release)
      [ "$(hold_state)" != host ] || echo held_on_server
      return 0
      ;;
    weekly_*)
      [ "$(weekly_state)" != not_installed ] || echo weekly_not_installed
      return 0
      ;;
  esac
  if [ -e "$machine_hold_file" ]; then
    echo on_hold
    return 0
  fi
  since=$(($(now) - 86400))
  if [ "$(awk -v from="$since" -v a="$action" '$1 >= from && $2 == a' "$work_done_file" 2>/dev/null | wc -l)" -ge \
    "$WORK_A_DAY" ]; then
    echo too_many
    return 0
  fi
  [ "$action" != refresh ] || return 0
  if [ "$(root_part)" = off ]; then
    echo system_part_off
    return 0
  fi
  if [ "$action" = restart ]; then
    if [ $(($(now) - $(booted_at))) -lt "$RESTART_UPTIME" ]; then
      echo too_soon
      return 0
    fi
    # Not head: what writes to it would fail.
    restart_blockers | awk 'NR == 1'
  fi
}

# note FILE LINE: added to FILE, and there when one looks. The limits and what is
# known after a restart depend on it, so nothing starts without.
note() { end_line "$1" && echo "$2" 2>/dev/null >>"$1" && [ "$(tail -n 1 "$1")" = "$2" ]; }
# Counts ACTION of the request ID; fails, and ends the request, when it cannot.
count_work() {
  ! note "$work_done_file" "$(now) $2" || return 0
  end_work "$1" "$2" failed "$CANNOT_WRITE"
  return 1
}
CANNOT_WRITE="nothing was done: .local cannot be written (a full disk?)"
record_work() {
  local version
  version="$(running_version)"
  record "$1" "$version" "$version" "" "$2" "${3:-}"
}
# How ACTION that started at SINCE went, from deployments.log; nothing when it
# has not come to an end.
work_outcome() {
  awk -F '\t' -v a="$1" -v from="$(date -u --date "@$2" +%Y-%m-%dT%H:%M:%SZ)" \
    '$2 == a && $1 >= from { r = $6 } END { print r }' "$DEPLOY_LOG" 2>/dev/null || true
}
# Tells the console, and the log that everybody is told from. When the database
# is away now, the next run reads it in the log.
end_work() {
  local id="$1" action="$2" result="$3" detail="${4:-}"
  record_work "$action" "$result" "$detail" || warn "deployments.log could not be written"
  say "$action: $result${detail:+ ($detail)}"
  progress "$id" "$result" || warn "the console was not told"
}
healthy_within() {
  local deadline=$((SECONDS + $1))
  until bash "$ROOT/scripts/smoke.sh" "$(running_version)" >"$ROOT/.local/smoke.log" 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || {
      cat "$ROOT/.local/smoke.log" >&2
      return 1
    }
    sleep "$WAIT_STEP"
  done
}
# The lock of deploy.sh and refresh.sh, and no backup; else the request waits.
take_turn() {
  if ! take_lock 0; then
    say "Another update is running: later"
  elif backup_running; then
    say "A backup is running: later"
    end_turn
  else
    return 0
  fi
  progress "$1" waiting
  return 1
}
end_turn() { exec {LAGANDA_LOCK}>&-; }

refresh_now() {
  local id="$1" since="$2" code=0 min_age=2 line step
  # The same images as the weekly run takes.
  ! is_test_server || min_age=0
  take_turn "$id" || return 0
  count_work "$id" refresh || {
    end_turn
    return 0
  }
  # refresh.sh takes it.
  end_turn
  bash "$ROOT/scripts/auto-updates.sh" now --min-age "$min_age" --lock-wait 0 </dev/null 2>&1 |
    while IFS= read -r line; do
      printf '%s\n' "$line"
      step=""
      case "$line" in
        "==> Building the services"* | "==> The apps' images"*) step=images ;;
        "==> "*": starting the new image") step=services ;;
      esac
      [ -z "$step" ] || progress "$id" running "$step" 2>/dev/null || true
    done || code="${PIPESTATUS[0]}"
  if [ "$code" = 75 ]; then
    say "Another update is running: later"
    # Somebody was faster: this was none of the day's.
    sed -i '$d' "$work_done_file"
    progress "$id" waiting
    return 0
  fi
  line="$(work_outcome refresh "$since")"
  progress "$id" "${line:-failed}" || warn "the console was not told"
}

# Follows root's unit, whether this run started it or an earlier one. A file in a
# directory that only root can write says how far it is.
follow_os_upgrade() {
  local id="$1" since="$2" started=0 far="" packages=0 told="" quiet=0
  while :; do
    read -r started far packages 2>/dev/null <"$HOST_STATE/upgrade" || true
    if [ "${started:-0}" -ge "$since" ] 2>/dev/null; then
      case "$far" in ok | unfetched | failed | full:*) break ;; esac
      if [ "$far" != "$told" ]; then
        [ "$far" != installing ] || progress "$id" running installing 2>/dev/null || true
        told="$far"
      fi
    fi
    # Not running: not yet, for some seconds, or any more.
    if os_work_running; then quiet=0; else quiet=$((quiet + 1)); fi
    [ "$quiet" -lt 6 ] || break
    sleep "$WAIT_STEP"
  done
  rm -f "$machine_file"
  if [ "${started:-0}" -lt "$since" ]; then
    end_work "$id" os_install failed "the service for the packages did not start"
  elif [[ "$far" =~ ^full:(/|/var|/boot)$ ]]; then
    end_work "$id" os_install failed "nothing was installed: the disk is too full (${BASH_REMATCH[1]}; df -h)"
  elif [ "$far" != ok ] && [ "$far" != unfetched ]; then
    end_work "$id" os_install failed \
      "the packages were not all installed (journalctl -u laganda-os-upgrade): $([ "$far" = failed ] && echo "apt failed" || echo interrupted)"
  else
    progress "$id" running health || true
    if ! healthy_within "$HEALTH_SECONDS"; then
      end_work "$id" os_install failed "$packages packages installed, but the installation is not healthy"
    elif [ "$far" = unfetched ]; then
      # Not ok: nobody may believe that the machine is up to date.
      end_work "$id" os_install failed \
        "$packages packages installed, but the lists were not all fetched: more may wait (journalctl -u laganda-os-upgrade)"
    else
      end_work "$id" os_install ok "$packages packages"
    fi
  fi
}
os_install() {
  local id="$1" since="$2"
  take_turn "$id" || return 0
  count_work "$id" os_install || {
    end_turn
    return 0
  }
  progress "$id" running downloading || true
  if start_as_root "$OS_UPGRADE"; then
    follow_os_upgrade "$id" "$since"
  else
    end_work "$id" os_install failed "the service for the packages could not be started"
  fi
  end_turn
}

restart_machine() {
  local id="$1" i
  take_turn "$id" || return 0
  if ! healthy_within "${LAGANDA_BEFORE_RESTART_SECONDS:-30}"; then
    warn "the installation is not healthy: not restarted"
    progress "$id" refused "" unhealthy
    end_turn
    return 0
  fi
  count_work "$id" restart || {
    end_turn
    return 0
  }
  # When this cannot be told, the console would wait for nothing: later.
  if ! progress "$id" running restarting; then
    end_turn
    return 0
  fi
  rm -f "$machine_file"
  if start_as_root "$OS_RESTART"; then
    # The machine stops this script. The run after the restart goes on in
    # resume_work.
    for ((i = 0; i < 24; i++)); do
      sleep "$WAIT_STEP"
      ! unit_is "$OS_RESTART" failed || break
    done
    if [ "$(systemctl is-system-running 2>/dev/null || true)" = stopping ]; then return 0; fi
  fi
  end_work "$id" restart failed "the machine did not restart (journalctl -u laganda-os-restart)"
  end_turn
}

do_work() {
  local id="$1" action="$2" since reason changed=true
  since="$(now)"
  rm -f "$work_file"
  if ! note "$work_file" "$id $action $since $(boot_id)"; then
    end_work "$id" "$action" failed "$CANNOT_WRITE"
    return 0
  fi
  # Before anything is done: what cannot be told is not begun.
  progress "$id" running checking || return 0
  reason="$(work_refusal "$action")"
  if [ -n "$reason" ]; then
    warn "$action is refused: $reason"
    progress "$id" refused "" "$reason"
    return 0
  fi
  say "An operator asks for: $action"
  case "$action" in
    hold) [ -e "$machine_hold_file" ] || note "$machine_hold_file" console || changed=false ;;
    release) rm -f "$machine_hold_file" || changed=false ;;
    weekly_on) rm -f "$weekly_off_file" || changed=false ;;
    weekly_off) touch "$weekly_off_file" || changed=false ;;
    # These tell how it went by themselves.
    refresh) refresh_now "$id" "$since" ;;
    os_install) os_install "$id" "$since" ;;
    restart) restart_machine "$id" ;;
  esac
  case "$action" in refresh | os_install | restart) return 0 ;; esac
  if [ "$changed" = true ]; then
    end_work "$id" "$action" ok
  else
    end_work "$id" "$action" failed "$CANNOT_WRITE"
  fi
}

# A request that was running when this script, or the machine, stopped. Never
# begun again: only what came of it is found out.
resume_work() {
  local id="$1" action="$2" line="" was="" since=0 boot="" result
  [ ! -s "$work_file" ] || read -r line was since boot <"$work_file"
  if [ "$line" != "$id" ] || [ "$was" != "$action" ]; then
    progress "$id" failed
    return 0
  fi
  result="$(work_outcome "$action" "$since")"
  if [ -n "$result" ]; then
    progress "$id" "$result"
    return 0
  fi
  case "$action" in
    os_install) follow_os_upgrade "$id" "$since" ;;
    restart)
      if [ "$boot" != "$(boot_id)" ]; then
        say "The machine has restarted"
        progress "$id" running health || true
        if healthy_within "$HEALTH_SECONDS"; then
          end_work "$id" restart ok
        else
          end_work "$id" restart failed "the machine restarted, but the installation is not healthy"
        fi
      elif [ $(($(now) - since)) -ge 300 ]; then
        end_work "$id" restart failed "the machine did not restart"
      fi
      ;;
    *) end_work "$id" "$action" failed "interrupted" ;;
  esac
}

# What the timer runs before the updates of the version. One that fails here must
# not stop those: nothing in it relies on set -e.
maintain() {
  local id action request_state rest
  report_machine || warn "the console was not told about the machine"
  read -r id action request_state rest <<<"$(host_sql "SELECT id, action, state FROM ops.host_work();" || true)"
  [ -n "$id" ] || return 0
  [[ "$id" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ && "$action" =~ $WORK &&
    "$request_state" =~ ^(waiting|running)$ && -z "$rest" ]] || {
    warn "the console's request has the wrong form: nothing done"
    return 0
  }
  if [ "$request_state" = running ]; then
    resume_work "$id" "$action"
  else
    do_work "$id" "$action"
  fi
  report_machine || warn "the console was not told about the machine"
}
