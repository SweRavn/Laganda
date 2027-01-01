#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of the rest of the server from the console (P3.26 part E2):
# scripts/lib/server-maintenance.sh, server-maintenance.sh, and root's part
# (infra/host), with fakes of docker, systemctl, sudo, apt, dpkg and smoke.sh in
# a temporary directory. Installs nothing and restarts nothing.
#   scripts/test-server-maintenance.sh
set -euo pipefail

source_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
export FAKE="$work/fake" LAGANDA_SYSROOT="$work/machine"
export LAGANDA_WAIT_STEP=0.1 LAGANDA_HEALTH_SECONDS=1
machine="$LAGANDA_SYSROOT" root="$work/root"
real_apt="$(command -v apt-get || true)"
mkdir -p "$FAKE/units" "$work/bin" "$work/asroot" "$machine"/{etc/{apt,systemd/system,sudoers.d},usr/local/lib,run/laganda-host} \
  "$machine"/var/{lib/{laganda-host,apt/lists},log/apt} "$machine/proc/sys/kernel/random"
unset LAGANDA_ROOT LAGANDA_ENV_FILE LAGANDA_DEPLOY_LOG LAGANDA_REPOSITORY LAGANDA_SIGNER_IDENTITY LAGANDA_VERIFY
export GIT_CONFIG_GLOBAL="$work/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name Test
git config --global user.email test@example.test
git config --global init.defaultBranch main
git config --global advice.detachedHead false

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'FAILED: %s\n' "$*" >&2
  cat "$work/output" "$FAKE/root-output" >&2 2>/dev/null || true
  exit 1
}
is() { [ "$2" = "$3" ] || die "$1: expected \"$2\", got \"$3\""; }
# What the fakes do is steered by files: it happens, or no longer does.
with() { touch "$FAKE/$1"; }
without() { rm -f "${FAKE:?}/$1"; }
# A file of the installation's own.
forget() { rm -f "${root:?}/.local/$1"; }

# --- The fakes ---------------------------------------------------------------------------
cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
all=" $* "
case "$all" in
  *" psql "*)
    [ ! -e "$FAKE/database-away" ] || exit 1
    case "$all" in *" --username laganda_host "*) ;; *) exit 9 ;; esac
    declare -A v=()
    sql=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --set) v[${2%%=*}]="${2#*=}" && shift ;;
        --command) sql="$2" && shift ;;
      esac
      shift
    done
    case "${sql:-$(cat)}" in
      *host_work*) cat "$FAKE/request" 2>/dev/null ;;
      *host_request*) ;;
      *host_progress*)
        echo "${v[state]} ${v[step]} ${v[refusal]}" | xargs >>"$FAKE/progress"
        # As the database: a request that is over is not shown again.
        read -r id action _ <"$FAKE/request"
        case "${v[state]}" in waiting | running) echo "$id $action ${v[state]}" ;; esac >"$FAKE/request.new"
        mv "$FAKE/request.new" "$FAKE/request"
        ;;
      *host_machine_report*) printf '%s' "${v[report]}" >"$FAKE/machine" ;;
      *host_report*) printf '%s' "${v[report]}" >"$FAKE/versions" ;;
      *) exit 9 ;;
    esac
    exit 0
    ;;
  *" exec -T backup "*) [ -e "$FAKE/backup-runs" ] ;;
  *" ps --quiet "*) printf 'c1\nc2\n' ;;
  " inspect --format {{.HostConfig.RestartPolicy.Name}} "*) cat "$FAKE/policies" ;;
  *) echo "docker: not expected:$all" >&2 && exit 9 ;;
esac
EOF
cat >"$work/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  "is-active laganda-os-"*) cat "$FAKE/units/$2" 2>/dev/null || echo inactive ;;
  "is-active "*) echo inactive ;;
  "is-enabled "*) grep -qx "$2" "$FAKE/enabled" && echo enabled || { echo disabled && exit 1; } ;;
  "show laganda-refresh.timer "*) echo "Wed 2027-01-06 04:50:00 UTC" ;;
  is-system-running) cat "$FAKE/system" 2>/dev/null || echo running ;;
  daemon-reload) ;;
  reboot) echo reboot >>"$FAKE/reboots" ;;
  *) echo "systemctl: not expected: $*" >&2 && exit 9 ;;
esac
EOF
# Only what the sudoers file allows, and then as systemd does it.
cat >"$work/bin/sudo" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE/sudo"
[ ! -e "$FAKE/sudo-refuses" ] || exit 1
[ "$1" = -n ] || exit 9
shift
grep -qF "$*" "$LAGANDA_SYSROOT/etc/sudoers.d/laganda-host" || exit 1
unit="${*: -1}"
case "$*" in "/usr/bin/systemctl start --no-block "*) ;; *) exit 9 ;; esac
[ ! -e "$FAKE/never-starts" ] || exit 0
name="${unit#laganda-}" && name="${name%.service}"
echo activating >"$FAKE/units/$unit"
# As sudo does: what root starts has none of the caller's files, its locks.
for fd in /proc/$$/fd/*; do
  fd="${fd##*/}"
  [ "$fd" -le 2 ] || [ "$fd" = 255 ] || eval "exec $fd>&-"
done
(
  if env -i FAKE="$FAKE" LAGANDA_SYSROOT="$LAGANDA_SYSROOT" /bin/bash "$FAKE/../asroot/$name"; then
    echo inactive >"$FAKE/units/$unit"
  else
    echo failed >"$FAKE/units/$unit"
  fi
) >"$FAKE/root-output" 2>&1 &
exit 0
EOF
cat >"$work/bin/apt-get" <<'EOF'
#!/usr/bin/env bash
case " $* " in
  *" --simulate "*) cat "$FAKE/plan" ;;
  # As apt: a source that does not answer is an error only when asked for.
  *" update "*)
    echo "$*" >>"$FAKE/apt"
    case "$* $(ls "$FAKE")" in *"Error-Mode=any update"*source-silent*) exit 100 ;; esac
    ;;
  *" upgrade "*)
    echo "$*" >>"$FAKE/apt"
    env >"$FAKE/apt-env"
    sleep 0.5
    while [ -e "$FAKE/apt-waits" ]; do sleep 0.1; done
    [ ! -e "$FAKE/apt-fails" ]
    ;;
  *) echo "apt-get: not expected: $*" >&2 && exit 9 ;;
esac
EOF
printf '#!/bin/sh\ncat "$FAKE/apt-config"\n' >"$work/bin/apt-config"
cat >"$work/bin/dpkg" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  --audit) cat "$FAKE/half" 2>/dev/null || true ;;
  *--configure*) echo "dpkg $*" >>"$FAKE/apt" ;;
  *) exit 9 ;;
esac
EOF
cat >"$work/bin/df" <<'EOF'
#!/usr/bin/env bash
free=$((20 * 1024 * 1024))
[ "${*: -1}" != "$(cat "$FAKE/full-disk" 2>/dev/null)" ] || free=$((140 * 1024))
printf 'Avail\n%s\n' "$free"
EOF
cat >"$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
echo "${*: -1}" >>"$FAKE/pings"
EOF
printf '#!/bin/sh\necho 0\n' >"$work/bin/id"
printf '#!/bin/sh\nexit 1\n' >"$work/bin/pgrep"
for name in visudo cosign unattended-upgrade; do printf '#!/bin/sh\nexit 0\n' >"$work/bin/$name"; done
chmod +x "$work/bin"/*
export PATH="$work/bin:$PATH"
# Root's scripts with the test's machine in place of this one.
for name in os-upgrade os-restart; do
  sed -e "s|^export PATH=/usr/sbin:/usr/bin:/sbin:/bin|export PATH=$work/bin:/usr/bin:/bin|" \
    -e "s|/usr/local/lib/laganda-host|$machine&|; s|/var/lib/laganda-host|$machine&|; s|/run/laganda-host|$machine&|" \
    -e "s|/etc/apt/preferences|$machine&|g; s|/proc/uptime|$machine&|" \
    "$source_root/infra/host/$name" >"$work/asroot/$name"
done

# --- A machine with an installation ------------------------------------------------------------
git init --quiet "$work/origin"
mkdir -p "$work/origin/scripts/lib" "$work/origin/infra"
cp "$source_root"/scripts/{server-updates,server-maintenance,auto-updates}.sh "$work/origin/scripts/"
cp "$source_root"/scripts/lib/*.sh "$work/origin/scripts/lib/"
cp -R "$source_root/infra/host" "$source_root/infra/systemd" "$work/origin/infra/"
printf '.env\n.local/\ndeployments.log\n' >"$work/origin/.gitignore"
cat >"$work/origin/scripts/smoke.sh" <<'EOF'
#!/usr/bin/env bash
[ ! -e "$FAKE/unhealthy" ]
EOF
cat >"$work/origin/scripts/refresh.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib/common.sh"
echo "$*" >>"$FAKE/refreshed"
take_lock || exit 75
[ ! -e "$FAKE/somebody-faster" ] || exit 75
say "Building the services' images with today's security fixes"
say "caddy: starting the new image"
[ ! -e "$FAKE/refresh-cut-off" ] || exit 1
result="$(cat "$FAKE/refresh-result" 2>/dev/null || echo ok)"
record refresh v1.0.0 v1.0.0 x "$result" "up to date (updated: caddy)"
[ "$result" = ok ] || exit 10
EOF
git -C "$work/origin" add --all && git -C "$work/origin" commit --quiet --message first
git -C "$work/origin" tag v1.0.0
git clone --quiet "$work/origin" "$root"
printf 'LAGANDA_VERSION=v1.0.0\nPOSTGRES_USER=postgres\nBACKUP_ENABLED=true\n' >"$root/.env"
printf 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\n' >"$machine/etc/os-release"
# booted SECONDS_AGO ID
booted() {
  echo "btime $(($(date +%s) - $1))" >"$machine/proc/stat"
  echo "$1.10 5.00" >"$machine/proc/uptime"
  echo "$2" >"$machine/proc/sys/kernel/random/boot_id"
}
booted 90000 first-boot
printf 'always\nunless-stopped\n' >"$FAKE/policies"
printf '%s\n' docker.service laganda-server-updates.timer laganda-refresh.timer >"$FAKE/enabled"
cat >"$FAKE/plan" <<'EOF'
Calculating upgrade...
4 upgraded, 1 newly installed, 0 to remove and 2 not upgraded.
Inst containerd.io [1.7] (1.8 Docker:24.04/noble [amd64])
Inst linux-image-6.8.0-51-generic (6.8.0-51.52 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst python3-security [1] (2 Ubuntu:24.04/noble-updates [all])
Inst openssl [3.0.13-0ubuntu3.4] (3.0.13-0ubuntu3.5 Ubuntu:24.04/noble-security [amd64])
Inst tzdata [2024a] (2024b Ubuntu:24.04/noble-updates [all])
Conf openssl (3.0.13-0ubuntu3.5 Ubuntu:24.04/noble-security [amd64])
EOF
cat >"$FAKE/apt-config" <<'EOF'
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF
cat >"$machine/var/log/apt/history.log" <<'EOF'
Start-Date: 2026-12-20  06:10:00
Upgrade: a
End-Date: 2026-12-20  06:12:00

Start-Date: 2026-12-21  06:10:00
Remove: b
End-Date: 2026-12-21  06:12:00
EOF

run() { TZ=UTC bash "$root/scripts/server-updates.sh" run >"$work/output" 2>&1 || die "server-updates.sh run failed"; }
maintenance() { TZ=UTC bash "$root/scripts/server-maintenance.sh" "$@" >"$work/output" 2>&1 || die "server-maintenance.sh $* failed"; }
id=01234567-89ab-7def-8123-456789abcdef
# ask ACTION [STATE]: what the console's database has, and a run of the timer.
ask() {
  # Two of them never begin in the same second: the timer's shortest is a minute.
  case "$1" in refresh | os_install | restart) sleep 1 ;; esac
  : >"$FAKE/progress"
  echo "$id $1 ${2:-waiting}" >"$FAKE/request"
  run
}
# The next day: nothing is counted, and the log's last second is over.
again() {
  forget console-work-started
  forget console-work
  sleep 1
}
look() {
  forget machine.json
  without request
  run
}
steps() { paste -sd, "$FAKE/progress"; }
last() { tail -n 1 "$FAKE/progress"; }
machine() { jq -r "$1" "$FAKE/machine"; }
logged() { tail -n 1 "$root/deployments.log" | cut -f2,6,7 | tr '\t' ' '; }
lines() { if [ -e "$1" ]; then wc -l <"$1"; else echo 0; fi; }

# --- 1. Off until it is turned on on the server -----------------------------------------------------
say "Nothing is done before it is turned on here"
for action in refresh weekly_off hold os_install restart; do
  ask "$action" && is "$action" "refused turned_off" "$(last)"
done
is "told" "false off off" "$(machine '"\(.turnedOn) \(.hold) \(.system.part)"')"
[ ! -e "$root/.local/hold-updates" ] && [ ! -e "$FAKE/sudo" ] && [ ! -e "$FAKE/refreshed" ] || die "something was done"

maintenance on --services-only
[ ! -e "$machine/etc/sudoers.d/laganda-host" ] || die "root's part was installed"
ask os_install && is "the services only" "refused system_part_off" "$(last)"
maintenance on
grep -q "ping-url" "$work/output" || die "nobody said that nobody outside notices"
is "what may be started as root" \
  "$(stat --format %U "$root/.env") ALL=(root) NOPASSWD: /usr/bin/systemctl start --no-block laganda-os-upgrade.service, /usr/bin/systemctl start --no-block laganda-os-restart.service" \
  "$(grep -v '^#' "$machine/etc/sudoers.d/laganda-host")"
if grep -Eq "Environment|@|\\\$|%|$root" <<<"$(grep -hv '^#' "$machine"/etc/systemd/system/laganda-os-*)"; then
  die "a unit takes something from outside"
fi

say "What the console is told about the machine"
look
is "packages" '{"waiting":4,"security":2,"docker":1,"keptBack":2}' "$(machine '.system.packages | del(.listsAt) | tojson')"
is "the system" "Ubuntu 24.04.1 LTS on no 2026-12-20T06:12:00Z" \
  "$(machine '.system | "\(.name) \(.part) \(.restart) \(.lastInstalledAt)"')"
is "by itself" '{"installs":true,"restarts":true,"restartsAt":"04:30"}' "$(machine '.system.byItself | tojson')"
is "the weekly run" "on 2027-01-06T04:50:00Z" "$(machine '"\(.weekly) \(.weeklyNextAt)"')"
is "nothing stops a restart" "[] null" "$(machine '"\(.system.restartBlockers | tojson) \(.busy)"')"
with backup-runs && run && is busy backup "$(machine .busy)"
without backup-runs

# --- 2. The form of a request ---------------------------------------------------------------------
say "Anything but the fixed list is nothing"
for hostile in deploy reboot 'os_install;id' "\$(touch $work/pwned)" --now 'os_install restart' ../refresh; do
  ask "$hostile" && is "$hostile" "" "$(cat "$FAKE/progress")"
done
id="x'; DROP" && ask hold && is "the ID" "" "$(cat "$FAKE/progress")"
id=01234567-89ab-7def-8123-456789abcdef
[ ! -e "$work/pwned" ] && [ ! -e "$FAKE/sudo" ] || die "a text was run as a command"

# --- 3. Hold, and the weekly run ---------------------------------------------------------------------
say "A hold stops everything, and one set on the server is ended there"
ask hold && is hold "running checking,ok" "$(steps)" && is told console "$(machine .hold)"
for action in refresh os_install restart; do
  ask "$action" && is "$action" "refused on_hold" "$(last)"
done
ask release && is release ok "$(last)" && is told off "$(machine .hold)" && is logged "release ok " "$(logged)"
bash "$root/scripts/server-updates.sh" hold >/dev/null
ask hold && ask release && is "the server's own hold" "refused held_on_server" "$(last)"
bash "$root/scripts/auto-updates.sh" release >/dev/null

say "The weekly run off and on, without root"
ask weekly_off && is off "ok off" "$(last) $(machine .weekly)"
bash "$root/scripts/auto-updates.sh" run >/dev/null && is "it does not run" 0 "$(lines "$FAKE/refreshed")"
ask refresh && is "but on request" ok "$(last)"
ask weekly_on && is on "ok on" "$(last) $(machine .weekly)"
bash "$root/scripts/auto-updates.sh" run --min-age 2 >/dev/null && is "it runs" 2 "$(lines "$FAKE/refreshed")"
sed -i /laganda-refresh/d "$FAKE/enabled"
ask weekly_on && is "no timer" "refused weekly_not_installed" "$(last)"
echo laganda-refresh.timer >>"$FAKE/enabled"

# --- 4. The services' security updates ------------------------------------------------------------------
say "The services, with their steps and how it went"
again && ask refresh
is steps "running checking,running images,running services,ok" "$(steps)"
is "as the weekly run" "--min-age 2 --lock-wait 0" "$(tail -n 1 "$FAKE/refreshed")"
is told "refresh ok" "$(machine '.updates[-1] | "\(.kind) \(.result)"')"
echo rolled_back >"$FAKE/refresh-result"
ask refresh && is "one that goes back" rolled_back "$(last)"
without refresh-result && with refresh-cut-off
sleep 1 && ask refresh && is "one that is cut off" failed "$(last)"
without refresh-cut-off
ask refresh && is "the fourth in a day" "refused too_many" "$(last)"
say "A wait is none of the day's, and no false alarm outside"
again
echo https://ping.test/x >"$root/.local/updates-ping-url"
without pings
(
  exec {held}>>"$root/.local/deploy.lock"
  flock "$held"
  for _ in 1 2 3; do ask refresh; done
  for action in refresh os_install restart; do
    ask "$action" && is "$action in somebody else's turn" waiting "$(last)"
  done
  is busy update "$(machine .busy)"
)
with backup-runs
for action in os_install restart; do
  ask "$action" && is "$action during a backup" waiting "$(last)"
done
without backup-runs
with somebody-faster && ask refresh && is "somebody was faster" waiting "$(last)"
without somebody-faster
is "nothing counted, nobody told" "0 0" "$(lines "$root/.local/console-work-started") $(lines "$FAKE/pings")"
ask refresh && is "and then it runs" ok "$(last)"
is "counted and told" "1 https://ping.test/x/0" "$(lines "$root/.local/console-work-started") $(cat "$FAKE/pings")"
forget updates-ping-url
[ ! -e "$FAKE/sudo" ] || die "root was asked"

say "Nothing starts when it cannot be written down"
without refreshed
for action in refresh os_install restart; do
  again && mkdir "$root/.local/console-work-started"
  ask "$action" && is "$action, not counted" failed "$(last)"
  rmdir "$root/.local/console-work-started"
done
for action in refresh os_install restart hold; do
  forget console-work && mkdir "$root/.local/console-work"
  ask "$action" && is "$action, not noted" failed "$(last)"
  rmdir "$root/.local/console-work"
done
[ ! -e "$FAKE/sudo" ] && [ ! -e "$FAKE/refreshed" ] || die "something was started"
printf '%s restart' "$(date +%s)" >"$root/.local/console-work-started"
ask refresh && is "after a torn line" "ok 2" "$(last) $(lines "$root/.local/console-work-started")"

say "A torn line in the log does not stop the report"
printf '2027-01-0\trefresh\tv1.0.0\tv1.0.0\tx\tok\t\n2027-01-0\tdeploy\tv1.0.0\tv1.0.0\tx\tok\t\n2027-01-01T10:00:00Z\tdeploy\tv0.9.0\tv1.0.0\tx\tok\t\0\0\n2027-01-' \
  >>"$root/deployments.log"
ask weekly_off && ask weekly_on && run
is "the rest" "true weekly_on" \
  "$(machine '"\(.updates | all(.finishedAt | test("^20..-..-..T..:..:..Z$"))) \(.updates[-1].kind)"')"
is "the versions" '[["2027-01-01T10:00:00Z",""]]' "$(jq -c '[.updates[] | [.finishedAt, .detail]]' "$FAKE/versions")"

# --- 5. The machine's packages ------------------------------------------------------------------------------
say "The packages: installed by root's unit, followed by the owner's"
again && ask os_install
is steps "running checking,running downloading,running installing,running health,ok" "$(steps)"
is logged "os_install ok 5 packages" "$(logged)"
is "only the unit's name" "-n /usr/bin/systemctl start --no-block laganda-os-upgrade.service" "$(cat "$FAKE/sudo")"
is "what apt is asked" "--yes --with-new-pkgs --no-remove -o Dir::Etc::Preferences=$machine/run/laganda-host/preferences -o DPkg::Lock::Timeout=900 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o APT::Get::AllowUnauthenticated=false -o Acquire::AllowInsecureRepositories=false -o APT::Keep-Downloaded-Packages=false upgrade" \
  "$(tail -n 1 "$FAKE/apt")"
if grep -E 'dist-upgrade|full-upgrade|autoremove|purge|--force-yes|--allow' "$FAKE/apt"; then die "too much"; fi
grep -q '^DEBIAN_FRONTEND=noninteractive$' "$FAKE/apt-env" && grep -q '^NEEDRESTART_SUSPEND=1$' "$FAKE/apt-env" ||
  die "apt may ask, or restart services"
is "what runs may use the old ones" advised "$(machine .system.restart)"
say "A source that does not answer: what is known is installed, and nobody is told that all is well"
touch -d "2 days ago" "$machine/var/lib/laganda-host/lists" && with source-silent
fetched="$(stat --format %Y "$machine/var/lib/laganda-host/lists")"
ask os_install && is "a source that does not answer" failed "$(last)"
is logged "os_install failed 5 packages installed, but the lists were not all fetched: more may wait (journalctl -u laganda-os-upgrade)" "$(logged)"
is "the lists are as old as before" "$fetched" "$(stat --format %Y "$machine/var/lib/laganda-host/lists")"
is "a restart is advised all the same" advised "$(machine .system.restart)"
without source-silent
touch "$machine/run/reboot-required" && look
is "the system says so" needed "$(machine .system.restart)"

say "A disk that is too full: nothing is touched"
for directory in / /var /boot; do
  again && echo "$directory" >"$FAKE/full-disk" && : >"$FAKE/apt"
  ask os_install && is "$directory" failed "$(last)"
  is logged "os_install failed nothing was installed: the disk is too full ($directory; df -h)" "$(logged)"
  is "$directory: apt" 0 "$(lines "$FAKE/apt")"
done
without full-disk

say "Packages that cannot be installed, and services that do not stand it"
again && with apt-fails
ask os_install && is "apt fails" failed "$(last)"
without apt-fails && with unhealthy
ask os_install && is "not healthy afterwards" failed "$(last)"
is logged "os_install failed 5 packages installed, but the installation is not healthy" "$(logged)"
without unhealthy && with never-starts
sleep 1 && ask os_install && is "the unit never starts" failed "$(last)"
without never-starts && again && with sudo-refuses
ask os_install && is "sudo refuses" failed "$(last)"
without sudo-refuses

say "Cut off in the middle: the packages go on, nothing is begun twice, nobody else begins"
again && with apt-waits
: >"$FAKE/progress" && : >"$FAKE/apt" && echo "$id os_install waiting" >"$FAKE/request"
bash "$root/scripts/server-updates.sh" run >"$work/output" 2>&1 &
cut_off=$!
until grep -qs installing "$FAKE/progress"; do sleep 0.1; done
kill -9 "$cut_off" && wait "$cut_off" 2>/dev/null || true
# shellcheck source=lib/common.sh
if (. "$root/scripts/lib/common.sh" && take_lock 1); then die "an update could start beside apt"; fi
run &
going=$!
sleep 1 && without apt-waits && wait "$going"
is "told by the next run" ok "$(last)"
is "installed once" 1 "$(grep -c ' upgrade$' "$FAKE/apt")"
say "The machine went down in the middle"
again
echo "$(date +%s) installing 5" >"$machine/var/lib/laganda-host/upgrade"
echo "$id os_install $(date +%s) first-boot" >"$root/.local/console-work"
: >"$FAKE/sudo"
ask os_install running && is interrupted failed "$(last)"
forget console-work && ask os_install running && is "nothing known of it" failed "$(steps)"
echo "$id refresh $(date +%s) first-boot" >"$root/.local/console-work" && : >"$FAKE/refreshed"
ask refresh running && is "the services" failed "$(steps)"
is "not begun again" "0 0" "$(lines "$FAKE/sudo") $(lines "$FAKE/refreshed")"

# --- 6. A restart ---------------------------------------------------------------------------------------------
say "Not when the services would not come back"
again
sed -i /docker.service/d "$FAKE/enabled"
ask restart && is docker "refused docker_not_enabled" "$(last)"
echo docker.service >>"$FAKE/enabled"
printf 'always\nno\n' >"$FAKE/policies"
ask restart && is containers "refused containers_not_restarting" "$(last)"
look && is "said before" containers_not_restarting "$(machine '.system.restartBlockers | join(",")')"
printf 'always\n' >"$FAKE/policies"
echo "linux-image half-configured" >"$FAKE/half"
ask restart && is "half a kernel" "refused packages_unfinished" "$(last)"
without half
booted 600 first-boot
ask restart && is "ten minutes ago" "refused too_soon" "$(last)"
booted 90000 first-boot
with unhealthy && LAGANDA_BEFORE_RESTART_SECONDS=1 ask restart && is "not healthy before" "refused unhealthy" "$(last)"
without unhealthy
is "root was not asked" 0 "$(lines "$FAKE/sudo")"

say "A restart, and what came of it after it"
echo stopping >"$FAKE/system"
ask restart
is steps "running checking,running restarting" "$(steps)"
is "root restarts" reboot "$(cat "$FAKE/reboots")"
without system
run && is "the machine has not stopped yet" "running restarting" "$(last)"
booted 130 second-boot
# PostgreSQL is not up yet.
with database-away
if TZ=UTC bash "$root/scripts/server-updates.sh" run >"$work/output" 2>&1; then die "without a database"; fi
without database-away && : >"$FAKE/progress" && run
is "after it" "running health,ok" "$(steps)"
is logged "restart ok " "$(logged)"
run && is "only once" 1 "$(lines "$FAKE/reboots")"
is "one line" 1 "$(grep -cP '\trestart\t.*\tok\t' "$root/deployments.log")"

say "One that does not come, and one after which the services are not well"
booted 90000 second-boot
again && ask restart && is "the machine goes on" failed "$(last)"
again && echo "$id restart $(date +%s) first-boot" >"$root/.local/console-work" && with unhealthy
ask restart running && is "not healthy after it" "running health,failed" "$(steps)"
without unhealthy

say "Root's own limits, whoever starts it"
: >"$FAKE/reboots"
as_root() { env -i FAKE="$FAKE" LAGANDA_SYSROOT="$machine" bash "$work/asroot/$1" "${@:2}" >"$work/output" 2>&1; }
booted 600 second-boot
if as_root os-restart; then die "again within half an hour"; fi
booted 90000 second-boot
echo activating >"$FAKE/units/laganda-os-upgrade.service"
if as_root os-restart; then die "in the middle of an installation"; fi
echo inactive >"$FAKE/units/laganda-os-upgrade.service"
if as_root os-restart now || as_root os-upgrade curl; then die "an argument was taken"; fi
is "no restart" 0 "$(lines "$FAKE/reboots")"

# --- 7. An update of the version changes the copies in the checkout, not root's -----------------------------------
echo "# newer" >>"$root/infra/host/os-upgrade"
look && is "root's part" outdated "$(machine .system.part)"
maintenance status
maintenance off
[ -z "$(find "$machine/etc" "$machine/usr" -name '*laganda*')" ] || die "something is left"
ask os_install && is "off again" "refused turned_off" "$(last)"

# --- 8. Docker's packages, with the real apt in a directory of its own (a simulation) --------------------------------
if [ -n "$real_apt" ]; then
  say "apt leaves Docker alone, removes nothing and takes what an update needs"
  dir="$work/apt" && mkdir -p "$dir"/{repo,etc/apt/{apt.conf.d,preferences.d},var/lib/{dpkg,apt/lists/partial},var/cache/apt/archives/partial}
  # has | new NAME [FIELD]: installed, and in the source.
  has() { printf 'Package: %s\nStatus: install ok installed\nVersion: 1\nArchitecture: amd64\nMaintainer: x\n%sDescription: x\n\n' "$1" "${2:+$2$'\n'}"; }
  new() {
    printf 'Package: %s\nVersion: 2\nArchitecture: amd64\nMaintainer: x\n%sFilename: ./x.deb\nSize: 1\nSHA256: %064d\nDescription: x\n\n' \
      "$1" "${2:+$2$'\n'}" 0
  }
  for name in openssl linux-generic clash wants-removal docker-ce containerd.io docker.io docker-compose-plugin; do
    has "$name"
  done >"$dir/var/lib/dpkg/status"
  {
    new openssl && new linux-generic "Depends: linux-image-2" && new linux-image-2
    new wants-removal "Conflicts: clash"
    new docker-ce "Depends: containerd.io (>= 2)" && new containerd.io && new docker.io && new docker-compose-plugin
  } >"$dir/repo/Packages"
  echo "deb [trusted=yes] file:$dir/repo ./" >"$dir/etc/apt/sources.list"
  apt_there() {
    LC_ALL=C "$real_apt" -o "Dir=$dir" -o "Dir::State::status=$dir/var/lib/dpkg/status" \
      -o "Dir::Etc::parts=$dir/etc/apt/apt.conf.d" -o APT::Architecture=amd64 -o APT::Sandbox::User= "$@"
  }
  apt_there update >"$work/output" 2>&1 || die "apt-get update"
  plan() {
    apt_there --simulate --with-new-pkgs --no-remove "$@" upgrade |
      awk '/^(Inst|Remv)/ { print $1 ":" $2 }' | sort | paste -sd' '
  }
  is "without the file" \
    "Inst:containerd.io Inst:docker-ce Inst:docker-compose-plugin Inst:docker.io Inst:linux-generic Inst:linux-image-2 Inst:openssl" \
    "$(plan)"
  # An administrator's own pins on Docker, in both places where apt looks: what
  # root's script makes of them still wins.
  printf 'Package: docker* containerd*\nPin: release *\nPin-Priority: 900\n' |
    tee "$machine/etc/apt/preferences" >"$dir/etc/apt/preferences.d/docker"
  maintenance on
  as_root os-upgrade || die "os-upgrade"
  grep -q "Pin-Priority: 900" "$machine/run/laganda-host/preferences" || die "the machine's preferences are gone"
  is "with it" "Inst:linux-generic Inst:linux-image-2 Inst:openssl" \
    "$(plan -o "Dir::Etc::Preferences=$machine/run/laganda-host/preferences")"
fi
say "The rest of the server works"
