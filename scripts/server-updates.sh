#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Updates of this server without logging in to it (P3.26 part E, ADR 0084;
# docs/operations/production.md, "Updating from the app"). A test server
# (TEST_SERVER=true) follows main by itself. Every other server updates only
# when an operator has asked for it in the console, and only to a release that
# this script has checked by itself: the console's word is worth nothing here.
# Opens no port and has no secret: it reads GitHub, and talks to the database
# with a role that has a few functions and no table (packages/db/migrations/0196).
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/server-updates.sh <command>

  sudo scripts/server-updates.sh on [--test-server URL]
                 test server: every five minutes, the newest commit of main when
                 all its checks on GitHub are green and its images are signed.
                 Every other server: looks every minute for an update that an
                 operator has asked for. URL: the test server's API, which
                 releases have run on for a week first (https://...)
  sudo scripts/server-updates.sh off
  scripts/server-updates.sh status
  scripts/server-updates.sh hold | release
                 update nothing until released, the weekly updates
                 (auto-updates.sh) included; release also tries again a version
                 that failed on the test server
  scripts/server-updates.sh run
                 what the timer runs
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
# shellcheck source=lib/github-checks.sh
. "$here/lib/github-checks.sh"
# shellcheck source=lib/server-maintenance.sh
. "$here/lib/server-maintenance.sh"
# shellcheck source=lib/approval.sh
. "$here/lib/approval.sh"

units=/etc/systemd/system
state="$ROOT/.local"
hold_file="$state/hold-updates"
url_file="$state/test-server-url"
seen_file="$state/test-server-seen"
failed_file="$state/failed-updates"
running_file="$state/console-update"
started_file="$state/console-updates-started"
facts_file="$state/server-updates.json"
approvals_file="$state/approvals-used"

DAY=86400
TESTED_DAYS=7
# The test server is asked every quarter of an hour. Nothing heard for a day,
# and the week starts again.
LOOK_SECONDS=840
SILENCE_SECONDS=$DAY
CONSOLE_UPDATES_A_DAY=3
FREE_GB=8
DUMPS=3
SIGNER="^https://github\.com/${REPOSITORY//./\\.}/\.github/workflows/images\.yml@refs"
RELEASE='^v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$'

now() { date +%s; }
is_test_server() { [ "$(env_get TEST_SERVER)" = true ]; }
running_version() { env_get LAGANDA_VERSION; }
descends() { git merge-base --is-ancestor "$1" "$2" 2>/dev/null; }

# --- The database: only the functions of laganda_host ---------------------------------------

database() {
  local name
  name="$(env_get POSTGRES_DB)"
  printf '%s' "${name:-laganda}"
}
# host_sql SQL [NAME VALUE]...: the values reach SQL as :'NAME', quoted by psql.
# Through the socket in the database's container; the role has no password.
host_sql() {
  local sql="$1" values=()
  shift
  while [ "$#" -gt 0 ]; do
    values+=(--set "$1=$2")
    shift 2
  done
  compose exec -T postgres psql --no-psqlrc --quiet --tuples-only --no-align --field-separator ' ' \
    --set ON_ERROR_STOP=1 "${values[@]}" --username laganda_host \
    --dbname "$(database)" <<<"$sql"
}
# progress ID STATE [STEP] [REFUSAL]
progress() {
  host_sql "SELECT ops.host_progress(:'id', :'state', nullif(:'step', ''), nullif(:'refusal', ''));" \
    id "$1" state "$2" step "${3:-}" refusal "${4:-}" >/dev/null
}

# --- What the test server runs, and for how long ----------------------------------------------

# A time that somebody else wrote, in one form; fails for what is no time.
utc() {
  [[ "$1" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,16}Z$ ]] &&
    date -u --date "$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null
}

# What the test server says, as JSON for the console. What it runs is written
# down with this machine's clock: production counts the week by itself.
look_at_test_server() {
  local answer version commit updated at result last=null
  [ -s "$url_file" ] || {
    echo null
    return 0
  }
  at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if ! answer="$(curl --proto '=https' --fail --silent --max-time 15 --max-filesize 20000 \
    "$(cat "$url_file")/api/v1/meta/test-server")" ||
    ! version="$(jq -er '.version | strings | select(test("^[0-9A-Za-z.-]{1,60}$"))' 2>/dev/null <<<"$answer")"; then
    jq -nc --arg at "$at" '{state: {checkedAt: $at, answers: false}, update: null}'
    return 0
  fi
  commit="$(jq -r '.commit | strings | select(test("^[0-9a-f]{40}$"))' <<<"$answer")"
  [ -z "$commit" ] || remember "$commit"
  updated="$(utc "$(jq -r '.updatedAt | strings' <<<"$answer")" || true)"
  result="$(jq -r '.last.result | strings | select(IN("ok", "rolled_back", "failed"))' <<<"$answer" 2>/dev/null || true)"
  if [ -n "$result" ] && last="$(utc "$(jq -r '.last.finishedAt | strings' <<<"$answer")")"; then
    last="$(jq -c --arg at "$last" --arg result "$result" '.last.version | strings
      | select(test("^[0-9A-Za-z.-]{1,60}$"))
      | {server: "test", finishedAt: $at, version: ., result: $result}' <<<"$answer")"
  fi
  jq -nc --arg at "$at" --arg version "$version" --arg updated "$updated" --argjson last "${last:-null}" '
    {state: {checkedAt: $at, answers: true, version: $version,
       updatedAt: (if $updated == "" then null else $updated end)}, update: $last}'
}

# A line when the commit is new, and otherwise once an hour.
remember() {
  local at last_at=0 last_commit=""
  at="$(now)"
  [ ! -s "$seen_file" ] || read -r last_at last_commit <<<"$(tail -n 1 "$seen_file")"
  if [ "$last_commit" = "$1" ] && [ $((at - last_at)) -lt 3600 ]; then return 0; fi
  echo "$at $1" >>"$seen_file"
  awk -v from=$((at - 60 * DAY)) '$1 >= from' "$seen_file" >"$seen_file.new"
  mv "$seen_file.new" "$seen_file"
}

# Since when the test server has run COMMIT, or a later commit of main that has
# it, without a break: seconds since 1970, or nothing.
tested_since() {
  local commit="$1" at seen since="" next
  local -A has=()
  next="$(now)"
  [ -s "$seen_file" ] || return 0
  while read -r at seen; do
    [ $((next - at)) -le "$SILENCE_SECONDS" ] || break
    if [ -z "${has[$seen]:-}" ]; then
      has[$seen]=no
      if descends "$commit" "$seen" && descends "$seen" origin/main; then has[$seen]=yes; fi
    fi
    [ "${has[$seen]}" = yes ] || break
    since="$at" next="$at"
  done < <(tac "$seen_file")
  echo "$since"
}
tested_enough() {
  local since
  since="$(tested_since "$1")"
  [ -n "$since" ] && [ $(($(now) - since)) -ge $((TESTED_DAYS * DAY)) ]
}

# --- Releases ------------------------------------------------------------------------------------

release_commit() { git rev-parse --verify --quiet "refs/tags/$1^{commit}"; }

# Is the release TAG newer than what runs, and a part of main?
is_newer() {
  local tag="$1" running commit running_commit
  running="$(running_version)"
  commit="$(release_commit "$tag")" && running_commit="$(commit_of_version "$running")" || return 1
  [ "$commit" != "$running_commit" ] && descends "$running_commit" "$commit" &&
    descends "$commit" origin/main || return 1
  [[ ! "$running" =~ ^v[0-9] ]] ||
    [ "$(printf '%s\n%s\n' "$running" "$tag" | sort -V | tail -n 1)" = "$tag" ]
}

# Signed by the images workflow for exactly this tag, from exactly this commit.
release_signed() {
  LAGANDA_SIGNER_IDENTITY="$(release_identity "$1")" LAGANDA_SIGNER_COMMIT="$2" images_signed "$1"
}

# Many changes of the database, or one that goes through a table's rows.
is_large() {
  local rows
  [ "$1" -lt 10 ] || return 0
  rows="$(git diff "$2" "$3" -- 'packages/db/migrations/*.sql' |
    grep -Eic '^\+ *(UPDATE |.*ALTER COLUMN .* TYPE )' || true)"
  [ "$rows" -gt 0 ]
}

# The releases that are newer than what runs, of the five newest, for the console.
releases_json() {
  local tag commit running_commit signed since migrations large notes at
  running_commit="$(commit_of_version "$(running_version)")" || {
    echo '[]'
    return 0
  }
  while read -r tag; do
    is_newer "$tag" || continue
    commit="$(release_commit "$tag")"
    signed=false large=false notes=""
    if release_signed "$tag" "$commit"; then signed=true; fi
    since="$(tested_since "$commit")"
    [ -z "$since" ] || since="$(date -u --date "@$since" +%Y-%m-%dT%H:%M:%SZ)"
    migrations="$(git diff --name-only --diff-filter=A "$running_commit" "$commit" -- \
      'packages/db/migrations/*.sql' | wc -l)"
    if is_large "$migrations" "$running_commit" "$commit"; then large=true; fi
    # Only a tag with a message has notes of its own.
    [ "$(git cat-file -t "refs/tags/$tag")" != tag ] ||
      notes="$(git for-each-ref --format='%(contents:subject)%0a%0a%(contents:body)' "refs/tags/$tag")"
    at="$(date -u --date "@$(git for-each-ref --format='%(creatordate:unix)' "refs/tags/$tag")" +%Y-%m-%dT%H:%M:%SZ)"
    jq -nc --arg version "$tag" --arg commit "$commit" --arg releasedAt "$at" --arg notes "$notes" --argjson migrations "$migrations" \
      --argjson large "$large" --argjson signed "$signed" --arg since "$since" '
      {version: $version, commit: $commit, releasedAt: $releasedAt, notes: ($notes | sub("\\s+$"; "") | .[:4000]),
       migrations: $migrations, large: $large, signed: $signed,
       testedSince: (if $since == "" then null else $since end)}'
  done < <(git tag --list 'v*' | grep -E "$RELEASE" | sort -rV | awk 'NR <= 5') | jq -sc .
}

# --- The report to the console ---------------------------------------------------------------------

# How the latest updates of this server went, from deployments.log: also those
# that somebody started by hand.
own_updates_json() {
  # Without a line that a power failure has torn: the database would refuse the
  # whole report for it.
  { tr -d '\000' <"$DEPLOY_LOG" | grep -P '\tdeploy\t' || true; } 2>/dev/null | tail -n 10 | jq -Rnc '
    [inputs | split("\t") | select(length >= 6)
     | {server: "this", finishedAt: .[0], from: .[2], version: .[3], result: .[5], detail: (.[6] // "")[:300]}
     | select((.finishedAt | test("^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$"))
         and (.version | test("^[0-9A-Za-z.-]{1,60}$")) and (.from | test("^[0-9A-Za-z.-]{1,60}$"))
         and (.result | IN("ok", "rolled_back", "failed")))]'
}

report() {
  local facts='{"testServer": null, "updates": [], "releases": []}' on_hold=false
  [ ! -s "$facts_file" ] || facts="$(cat "$facts_file")"
  [ ! -e "$hold_file" ] || on_hold=true
  host_sql "SELECT ops.host_report(:'report');" report "$(jq -nc --argjson facts "$facts" \
    --argjson own "$(own_updates_json)" --argjson approval "$(approval_json)" --argjson hold "$on_hold" --arg version "$(running_version)" \
    '$facts + {onHold: $hold, approval: $approval, version: $version, updates: ($facts.updates + $own)}')" >/dev/null
}

# Asks GitHub, the registry and the test server; what they say is kept for the
# reports in between.
look_around() {
  local test_server
  git fetch --quiet --tags origin main || warn "git fetch failed"
  test_server="$(look_at_test_server)"
  jq -nc --argjson test "$test_server" --argjson releases "$(releases_json)" --arg version "$(running_version)" '
    {testServer: $test.state, updates: [$test.update | values], releases: $releases, newerThan: $version}' \
    >"$facts_file.new"
  mv "$facts_file.new" "$facts_file"
}
facts_are_fresh() {
  [ -s "$facts_file" ] && [ $(($(now) - $(stat --format %Y "$facts_file"))) -lt "$LOOK_SECONDS" ] &&
    [ "$(jq -r .newerThan "$facts_file")" = "$(running_version)" ]
}

# --- The mail server -------------------------------------------------------------------------

# One changed in the console (P3.47, ADR 0108). The login service has a copy of
# its own, and the right to change it is only here: the API asks, and the tools
# image makes both changes or neither. Nothing of the settings comes here.
change_mail() {
  local result
  # An installation that is older than this, or a database that is away, has nothing.
  [ "$(host_sql "SELECT ops.host_mail();" 2>/dev/null || true)" = t ] || return 0
  # Not while the services are being replaced; the lock is given back for what comes next.
  if ! take_lock; then
    exec {LAGANDA_LOCK}>&-
    return 0
  fi
  result=failed
  if zitadel_token "$(env_get AUTH_ISSUER)"; then
    result="$(tools "$(running_version)" -e ZITADEL_PAT -e ZITADEL_URL -- auth:mail 2>/dev/null </dev/null || true)"
  fi
  unset ZITADEL_PAT
  exec {LAGANDA_LOCK}>&-
  case "$result" in
    nothing | tidied) ;;
    changed) say "The mail server is changed, as asked for in the console" ;;
    taken_back) warn "the mail server could not be changed: both are as they were" ;;
    *) warn "the login service or the database does not answer: the mail server is tried again" ;;
  esac
}

# --- Production: what an operator has asked for ----------------------------------------------------

# Why this release is not installed; nothing when it may be. Asks everything
# again: the request comes from the web, and may be anybody's.
refusal() {
  local version="$1" urgent="$2" id="$3" commit code=0 started
  if [ -e "$hold_file" ]; then
    echo on_hold
    return 0
  fi
  started="$(awk -v from=$(($(now) - DAY)) '$1 >= from' "$started_file" 2>/dev/null | wc -l)"
  if [ "$started" -ge "$CONSOLE_UPDATES_A_DAY" ]; then
    echo too_many
    return 0
  fi
  commit="$(release_commit "$version")" || {
    echo unknown_release
    return 0
  }
  is_newer "$version" || {
    echo not_newer
    return 0
  }
  release_signed "$version" "$commit" || code=$?
  case "$code" in
    0)
      if [ "$urgent" != t ] && ! tested_enough "$commit"; then
        echo not_tested
      elif approval_on; then
        not_approved "$id" "$version" "$commit"
      fi
      ;;
    1) echo no_images ;;
    *) echo unsigned ;;
  esac
}

# Why there is no yes to VERSION at COMMIT from one of this server's own keys;
# nothing when there is. Each yes is for one request.
not_approved() {
  local approval used reason
  approval="$(host_sql "SELECT ops.host_approval(:'id');" id "$1" 2>/dev/null || true)"
  reason="$(approval_refusal "$2" "$3" "$approval")"
  if [ -n "$reason" ]; then
    echo "$reason"
    return 0
  fi
  # The text that was signed, and not the signature: that has another valid form.
  used="$(approval_text "$2" "$3" "$(jq -r .time <<<"$approval")" | openssl dgst -sha256 -r | cut -d ' ' -f 1)"
  if awk -v used="$used" -v id="$1" '$1 == used && $2 != id { found = 1 } END { exit !found }' \
    "$approvals_file" 2>/dev/null; then
    echo not_approved
    return 0
  fi
  echo "$used $1" >>"$approvals_file" || echo not_approved
}

step_of() {
  case "$1" in
    "==> Pulling "*) echo images ;;
    "==> Backup before "*) echo backup ;;
    "==> Migrating "*) echo migrating ;;
    "==> Starting v"*) echo starting ;;
  esac
}

# How the update to VERSION that started at SINCE went, from deployments.log.
outcome() {
  local result
  result="$(awk -F '\t' -v v="$1" -v from="$(date -u --date "@$2" +%Y-%m-%dT%H:%M:%SZ)" \
    '$2 == "deploy" && $4 == v && $1 >= from { r = $6 } END { print r }' "$DEPLOY_LOG" 2>/dev/null || true)"
  case "$result" in ok | rolled_back) echo "$result" ;; *) echo failed ;; esac
}

handle_request() {
  local id version urgent request_state reason line step code=0 since rest
  read -r id version urgent request_state rest <<<"$(host_sql \
    "SELECT id, version, urgent, state FROM ops.host_request();")"
  [ -n "$id" ] || return 0
  # Never further than this with anything else: not to git, a command or a log.
  [[ "$id" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ && "$version" =~ $RELEASE &&
    "$urgent" =~ ^[tf]$ && "$request_state" =~ ^(waiting|running)$ && -z "$rest" ]] ||
    die "the console's request has the wrong form: nothing done"

  if [ "$request_state" = running ]; then
    # This machine, or this script, stopped in the middle.
    line="" since=0
    [ ! -s "$running_file" ] || read -r line since <"$running_file"
    if [ "$line" = "$id" ]; then
      progress "$id" "$(outcome "$version" "$since")"
    else
      progress "$id" failed
    fi
    return 0
  fi

  say "An operator asks for $version"
  since="$(now)"
  echo "$id $since" >"$running_file"
  progress "$id" running checking
  git fetch --quiet --tags origin main || warn "git fetch failed"
  reason="$(refusal "$version" "$urgent" "$id")"
  if [ -n "$reason" ]; then
    warn "$version is refused: $reason"
    progress "$id" refused "" "$reason"
    return 0
  fi
  echo "$since" >>"$started_file"
  # deploy.sh checks the same signature again, on what it pulls. The console
  # may be away while it runs: a step that cannot be told is left out.
  LAGANDA_VERIFY=true LAGANDA_SIGNER_IDENTITY="$(release_identity "$version")" \
    LAGANDA_SIGNER_COMMIT="$(release_commit "$version")" \
    bash "$here/deploy.sh" "$version" --pull </dev/null 2>&1 |
    while IFS= read -r line; do
      printf '%s\n' "$line"
      step="$(step_of "$line")"
      [ -z "$step" ] || progress "$id" running "$step" 2>/dev/null || true
    done || code="${PIPESTATUS[0]}"
  if [ "$code" = 75 ]; then
    say "Another update is running: later"
    progress "$id" waiting
    return 0
  fi
  # When the database is away now, the next run reads it in deployments.log.
  progress "$id" "$(outcome "$version" "$since")" || warn "the console was not told"
}

run_production() {
  facts_are_fresh || look_around
  report
  handle_request
  # How it went, and what is newer than what runs now.
  facts_are_fresh || look_around
  report
}

# --- The test server follows main --------------------------------------------------------------------

# A failure is told once and not tried again: a newer commit is.
give_up() {
  local commit="$1" detail="${2:-}"
  [ -z "$detail" ] ||
    record deploy "$(running_version)" "$(version_of_commit "$commit")" "$commit" failed "$detail"
  echo "$commit" >>"$failed_file"
  warn "${detail:-the update failed}: ${commit:0:12} is not tried again (scripts/server-updates.sh release)"
}

# The databases as they are before the update, the newest few. Personal data
# (the testers'): only for the owner of the installation.
dump() {
  local dir="$state/dumps" name old
  (umask 077 && mkdir -p "$dir") || return 1
  for name in "$(database)" zitadel; do
    # One name for what is not finished: the next run writes over it.
    (umask 077 && compose exec -T postgres pg_dump --format=custom --username "$(env_get POSTGRES_USER)" \
      --dbname "$name" </dev/null >"$dir/unfinished") || return 1
    [ -s "$dir/unfinished" ] || return 1
    mv "$dir/unfinished" "$dir/$name-$(date -u +%Y%m%dT%H%M%SZ).dump"
    while read -r old; do
      rm -f -- "$old"
    done < <(find "$dir" -maxdepth 1 -type f -name "$name-*.dump" | sort -r | tail -n +$((DUMPS + 1)))
  done
}

free_gb() {
  local kb
  kb="$(df --output=avail -k "$(docker info --format '{{.DockerRootDir}}')" | tail -n 1)" || return 1
  echo $((kb / 1024 / 1024))
}

follow_main() {
  local head running_commit code=0 options=() signer
  [ ! -e "$hold_file" ] || return 0
  git fetch --quiet --tags origin main || {
    warn "git fetch failed: later"
    return 0
  }
  head="$(git rev-parse origin/main)"
  running_commit="$(commit_of_version "$(running_version)")" || {
    warn "$(running_version) is no version of this checkout: nothing done"
    return 0
  }
  if [ "$head" = "$running_commit" ] || grep -qsx "$head" "$failed_file"; then return 0; fi
  descends "$running_commit" "$head" || {
    warn "what runs is not a part of main: deploy by hand once"
    return 0
  }
  checks_green "$REPOSITORY" "$head" || return 0
  signer="$SIGNER/(heads/main|tags/v[0-9].*)\$"
  LAGANDA_SIGNER_IDENTITY="$signer" LAGANDA_SIGNER_COMMIT="$head" images_signed "$(version_of_commit "$head")" || {
    warn "the checks of ${head:0:12} are green, but its signed images are not there: later"
    return 0
  }

  # Not in the middle of a refresh or somebody's deploy.
  take_lock || return 0
  if [ "$(free_gb)" -lt "$FREE_GB" ]; then
    give_up "$head" "less than $FREE_GB GB free disk"
    return 0
  fi
  if [ "$(env_get BACKUP_ENABLED)" != true ]; then
    say "A copy of the databases (.local/dumps)"
    dump || {
      give_up "$head" "the databases could not be copied"
      return 0
    }
    options=(--no-backup)
  fi
  # deploy.sh takes it.
  exec {LAGANDA_LOCK}>&-
  LAGANDA_VERIFY=true LAGANDA_SIGNER_IDENTITY="$signer" LAGANDA_SIGNER_COMMIT="$head" \
    bash "$here/deploy.sh" main --commit "$head" --pull "${options[@]}" </dev/null || code=$?
  case "$code" in
    0 | 75) ;;
    *) give_up "$head" ;;
  esac
}

run_test_server() {
  report || warn "the console was not told"
  follow_main
  report || warn "the console was not told"
}

# --- Commands ------------------------------------------------------------------------------------------

turn_on() {
  local url="" owner every version name
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --test-server) url="${2:?--test-server takes https://<name>}" && shift ;;
      *) usage >&2 && die "unknown option $1" ;;
    esac
    shift
  done
  [ "$(id -u)" = 0 ] || die "run it with sudo"
  [ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
  url="${url%/}"
  [ -z "$url" ] || [[ "$url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || die "--test-server takes https://<name>"
  for name in cosign jq curl; do
    command -v "$name" >/dev/null ||
      die "$name is not installed: docs/operations/production.md, \"Updating from the app\""
  done
  owner="$(stat --format %U "$ENV_FILE")"
  [ "$owner" = root ] || grep -qw docker <<<"$(id -nG "$owner")" || die "$owner may not use Docker (group docker)"
  every=1min
  if is_test_server; then
    every=5min
    [ -z "$url" ] || die "this is the test server: --test-server is for the other one"
  fi
  # The role the service has in the database.
  version="$(running_version)"
  tools "$version" -- db:bootstrap || die "the database's roles could not be made"
  host_sql "SELECT 1 FROM ops.host_request();" >/dev/null ||
    die "$version is older than this function: update once with scripts/deploy.sh first"
  install -d -o "$owner" "$state"
  if [ -n "$url" ]; then
    printf '%s\n' "$url" >"$url_file"
    chown "$owner" "$url_file"
  fi
  for name in laganda-server-updates.service laganda-server-updates.timer; do
    sed -e "s|@USER@|$owner|g" -e "s|@ROOT@|$ROOT|g" -e "s|@EVERY@|$every|g" \
      "$ROOT/infra/systemd/$name" >"$units/$name"
  done
  systemctl daemon-reload
  systemctl enable --now laganda-server-updates.timer
  say "On: looks every ${every%min} min"
  is_test_server || [ -s "$url_file" ] ||
    warn "no test server is known: only urgent updates can be asked for (--test-server URL)"
}

show_status() {
  [ ! -e "$hold_file" ] || say "On hold (scripts/server-updates.sh release)"
  say "Runs $(running_version)"
  systemctl list-timers --all laganda-server-updates.timer --no-pager || true
  if is_test_server; then
    [ ! -s "$failed_file" ] || say "Not tried again: $(tail -n 3 "$failed_file" | cut -c1-12 | xargs)"
  elif [ -s "$facts_file" ]; then
    jq -r '"Test server: \(.testServer.version // "does not answer")",
      (.releases[] | "\(.version): signed \(.signed), on the test server since \(.testedSince // "-")")' "$facts_file"
  fi
  { grep -P '\tdeploy\t' "$DEPLOY_LOG" 2>/dev/null || true; } | tail -n 5
}

main() {
  local command="${1:-}" own_lock
  [ "$#" -eq 0 ] || shift
  case "$command" in
    on) turn_on "$@" ;;
    off)
      [ "$(id -u)" = 0 ] || die "run it with sudo"
      systemctl disable --now laganda-server-updates.timer
      say "Off. Update by hand: scripts/deploy.sh"
      ;;
    status) show_status ;;
    hold)
      mkdir -p "$state"
      # Set here, and only ended here: not from the console.
      echo host >"$hold_file"
      say "On hold"
      ;;
    release)
      rm -f "$hold_file" "$failed_file"
      say "Released"
      ;;
    run)
      [ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: install first (scripts/install.sh)"
      cd "$ROOT"
      mkdir -p "$state"
      # One at a time, also when somebody runs it by hand.
      exec {own_lock}>>"$state/server-updates.lock"
      flock --nonblock "$own_lock" || exit 75
      [ ! -f "$here/host-figures.sh" ] || bash "$here/host-figures.sh" report || true # The statistics (P3.48).
      change_mail || warn "the mail server was not looked after"
      # The services, the machine's packages and its restart (part E2).
      maintain || warn "the rest of the server was not looked after"
      if is_test_server; then run_test_server; else run_production; fi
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
