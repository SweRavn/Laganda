#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of scripts/server-updates.sh and of the small apps' auto-update.sh
# (P3.26 part E) with real git repositories in a temporary directory, and fakes
# of docker, cosign, curl, df and deploy.sh. Touches no installation.
#   scripts/test-server-updates.sh
# shellcheck disable=SC2016 # What looks like code in the texts must stay text.
set -euo pipefail

source_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export FAKE="$work/fake"
mkdir -p "$FAKE" "$work/bin"
unset LAGANDA_ROOT LAGANDA_ENV_FILE LAGANDA_DEPLOY_LOG LAGANDA_REPOSITORY LAGANDA_SIGNER_IDENTITY LAGANDA_VERIFY
export GIT_CONFIG_GLOBAL="$work/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name Test
git config --global user.email test@example.test
git config --global init.defaultBranch main
git config --global advice.detachedHead false

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'FAILED: %s\n' "$*" >&2
  cat "$work/output" >&2 2>/dev/null || true
  exit 1
}
is() { [ "$2" = "$3" ] || die "$1: expected \"$2\", got \"$3\""; }

# --- The fakes ---------------------------------------------------------------------------
cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
all=" $* "
case "$all" in
  *" psql "*)
    [ ! -e "$FAKE/database-away" ] || exit 1
    case "$all" in *" --username laganda_host "*) ;; *) exit 9 ;; esac
    declare -A v=()
    while [ "$#" -gt 0 ]; do
      if [ "$1" = --set ]; then v[${2%%=*}]="${2#*=}" && shift; fi
      shift
    done
    case "$(cat)" in
      *host_request*) cat "$FAKE/request" 2>/dev/null ;;
      *host_approval*) [ "${v[id]}" = "$(cut -d ' ' -f 1 "$FAKE/request")" ] && cat "$FAKE/approval" 2>/dev/null ;;
      *host_progress*) echo "${v[state]} ${v[step]} ${v[refusal]}" | xargs >>"$FAKE/progress" ;;
      *host_mail*) [ ! -e "$FAKE/mail-old" ] && { [ -e "$FAKE/mail" ] && echo t || echo f; } ;;
      *host_report*) printf '%s' "${v[report]}" >"$FAKE/report" ;;
      *) exit 9 ;;
    esac
    exit 0
    ;;
  *" pg_dump "*) [ ! -e "$FAKE/dump-fails" ] && echo dump ;;
  *" imagetools inspect "*)
    tag="${*: -1}" && tag="${tag##*:}"
    grep -qs "^$tag " "$FAKE/signatures" && echo "sha256:$tag"
    ;;
  *" cp zitadel:/zitadel/bootstrap/admin.pat "*)
    [ ! -e "$FAKE/zitadel-away" ] && echo the-admins-token >"${*: -1}"
    ;;
  *" tools auth:mail "*)
    # The token by name only: what is on a command line, others on the machine can read.
    [[ "$all" != *the-admins-token* && "$ZITADEL_PAT" = the-admins-token ]] || exit 9
    echo "$LAGANDA_VERSION $ZITADEL_URL" >>"$FAKE/mail-runs"
    cat "$FAKE/mail"
    ;;
  " info "*) echo / ;;
  # The small apps' compose.
  *" config --format json "*) cat "$SMALL/experiments/storage.json" ;;
  *" ps --all --services "*) printf 'tournament\ncaddy\n' ;;
  *" port tournament "*) echo 127.0.0.1:8090 ;;
  *" up "*) echo "$(git -C "$SMALL" rev-parse HEAD) ${all#* up }" >>"$FAKE/started" ;;
  *" logs "*) ;;
  *) echo "docker: not expected:$all" >&2 && exit 9 ;;
esac
EOF
# <tag> <the workflow's ref> <its commit>: what is signed, and by what.
cat >"$work/bin/cosign" <<'EOF'
#!/usr/bin/env bash
image="${*: -1}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --certificate-identity-regexp) identity="$2" ;;
    --certificate-github-workflow-sha) commit="$2" ;;
  esac
  shift
done
read -r _ ref signed <<<"$(grep "^${image##*@sha256:} " "$FAKE/signatures")"
[[ "https://github.com/SweRavn/Laganda/.github/workflows/images.yml@refs/$ref" =~ $identity ]] &&
  [ "$signed" = "$commit" ]
EOF
cat >"$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
url="${*: -1}"
case "$url" in
  https://api.github.com/*) echo x >>"$FAKE/calls" && cat "$FAKE/checks" 2>/dev/null || exit 22 ;;
  https://test.example/api/v1/meta/test-server) cat "$FAKE/test-server" 2>/dev/null || exit 22 ;;
  */healthz) [ ! -e "$SMALL/experiments/broken" ] ;;
  *) echo "curl: not expected: $url" >&2 && exit 9 ;;
esac
EOF
cat >"$work/bin/df" <<'EOF'
#!/usr/bin/env bash
printf 'Avail\n%s\n' "$(cat "$FAKE/free-kb")"
EOF
chmod +x "$work/bin"/*
export PATH="$work/bin:$PATH"

# --- main, and an installation of it ---------------------------------------------------------
origin="$work/origin" root="$work/root"
export SMALL="$work/small"
git init --quiet "$origin"
mkdir -p "$origin/scripts/lib" "$origin/packages/db/migrations" "$origin/experiments/tournament/server"
cp "$source_root/scripts/server-updates.sh" "$origin/scripts/"
cp "$source_root/scripts/lib/common.sh" "$source_root/scripts/lib/github-checks.sh" \
  "$source_root/scripts/lib/server-maintenance.sh" "$source_root/scripts/lib/approval.sh" "$origin/scripts/lib/"
cp "$source_root/experiments/tournament/server/auto-update.sh" "$origin/experiments/tournament/server/"
echo '{"name": "tournament", "volumes": {"data": {"name": "tournament_data"}}}' >"$origin/experiments/storage.json"
printf '.env\n.local/\ndeployments.log\n' >"$origin/.gitignore"
# As deploy.sh: takes the lock, says its steps, records how it went.
cat >"$origin/scripts/deploy.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib/common.sh"
cd "$ROOT"
echo "$* | $LAGANDA_VERIFY $LAGANDA_SIGNER_COMMIT" >>"$FAKE/deployed"
take_lock || exit 75
from="$(env_get LAGANDA_VERSION)" to="$1" commit="${3:-}"
if [ "$to" = main ]; then to="$(version_of_commit "$commit")"; else commit="$(commit_of_version "$to")"; fi
say "Pulling images"
say "Backup before the migration"
say "Migrating the database ($to)"
say "Starting $to"
if [ -e "$FAKE/deploy-fails" ]; then
  record deploy "$from" "$to" "$commit" rolled_back "not ready; $from runs again"
  exit 1
fi
git checkout --quiet --detach "$commit"
env_set LAGANDA_VERSION "$to"
record deploy "$from" "$to" "$commit" ok
EOF
commit() {
  git -C "$origin" add --all
  git -C "$origin" commit --quiet --allow-empty --message "$1"
  git -C "$origin" rev-parse HEAD
}
signed() { echo "$1 ${2:-heads/main} ${3:-$(git -C "$origin" rev-parse HEAD)}" >>"$FAKE/signatures"; }
release() {
  git -C "$origin" tag "$1" "${@:2}"
  signed "$1" "tags/$1" "$(git -C "$origin" rev-parse "$1^{commit}")"
}
green() {
  local head="${1:-$(git -C "$origin" rev-parse HEAD)}"
  jq -n --arg head "$head" '["ci", "commits", "images", "production", "security"]
    | {total_count: 5, workflow_runs: map({path: ".github/workflows/\(.).yml", head_sha: $head,
        head_branch: "main", status: "completed", conclusion: "success"})}' >"$FAKE/checks"
}
try() { bash "$root/scripts/server-updates.sh" run >"$work/output" 2>&1; }
# A run that fails ends the test, so that no check after it is passed over.
run() { try || die "server-updates.sh run failed"; }
version() { sed -n 's/^LAGANDA_VERSION=//p' "$root/.env"; }
lines() { wc -l 2>/dev/null <"$1" || echo 0; }
reported() { jq -r "$1" "$FAKE/report"; }
echo $((100 * 1024 * 1024)) >"$FAKE/free-kb"

first="$(commit first)"
release v1.0.0
git clone --quiet "$origin" "$root"
installation() {
  printf 'LAGANDA_VERSION=%s\nPOSTGRES_USER=postgres\nTEST_SERVER=%s\nBACKUP_ENABLED=%s\n' "$1" "$2" "$3" >"$root/.env"
}

# --- 1. The test server follows main ------------------------------------------------------------
installation v1.0.0 true false
say "Nothing new: nothing is asked for"
run && is version v1.0.0 "$(version)" && [ ! -e "$FAKE/calls" ] || die "GitHub was asked"

second="$(commit second)"
sha="sha-${second::12}"
signed "$sha"
say "Checks that are not green, or no answer: later"
run && is "no answer" v1.0.0 "$(version)"
for change in '.workflow_runs[0].status = "in_progress"' '.workflow_runs[1].conclusion = "failure"' \
  '.workflow_runs[1].conclusion = "cancelled"' 'del(.workflow_runs[3])' '.workflow_runs = []' \
  '.workflow_runs[2].conclusion = "skipped"' '.workflow_runs[0].head_sha = "x"' '{message: "rate limit exceeded"}'; do
  green && jq "$change" "$FAKE/checks" >"$FAKE/changed" && mv "$FAKE/changed" "$FAKE/checks"
  run && is "$change" v1.0.0 "$(version)"
done
green
say "Images that are missing, or signed for something else: later"
sed -i "/^$sha /d" "$FAKE/signatures"
run && is "no images" v1.0.0 "$(version)"
signed "$sha" heads/main "$first"
run && is "another commit's images" v1.0.0 "$(version)"
sed -i "/^$sha /d" "$FAKE/signatures"
signed "$sha" heads/other
run && is "another branch's images" v1.0.0 "$(version)"
sed -i "/^$sha /d" "$FAKE/signatures"
signed "$sha"
say "On hold, or somebody else's turn: later"
bash "$root/scripts/server-updates.sh" hold >/dev/null
run && is "on hold" v1.0.0 "$(version)" && is hold true "$(reported .onHold)"
bash "$root/scripts/server-updates.sh" release >/dev/null
(
  exec {held}>>"$root/.local/deploy.lock"
  flock "$held"
  run && is "the lock is taken" v1.0.0 "$(version)"
)
[ ! -e "$FAKE/deployed" ] || die "deploy.sh ran"
say "Green and signed: a copy of the databases, and the update"
run && is version "$sha" "$(version)"
is deploy.sh "main --commit $second --pull --no-backup | true $second" "$(cat "$FAKE/deployed")"
is dumps 2 "$(find "$root/.local/dumps" -name '*.dump' -perm 600 | wc -l)"
is "reported" "$sha ok" "$(reported '.updates[-1] | "\(.version) \(.result)"')"
run && is "only once" 1 "$(lines "$FAKE/deployed")"

say "One that fails is not tried again; a newer one is"
third="$(commit third)"
signed "sha-${third::12}" && green && touch "$FAKE/deploy-fails"
run && run
is "tries" 2 "$(lines "$FAKE/deployed")"
is "reported" rolled_back "$(reported '.updates[-1].result')"
rm "$FAKE/deploy-fails"
echo $((2 * 1024 * 1024)) >"$FAKE/free-kb"
fourth="$(commit fourth)"
signed "sha-${fourth::12}" && green
run && run
is "a full disk is told once" 1 "$(grep -c 'free disk' "$root/deployments.log")"
echo $((100 * 1024 * 1024)) >"$FAKE/free-kb"
bash "$root/scripts/server-updates.sh" release >/dev/null
touch "$FAKE/dump-fails"
run && is "no update without a copy" "$sha" "$(version)"
rm "$FAKE/dump-fails"
bash "$root/scripts/server-updates.sh" release >/dev/null
touch "$FAKE/database-away"
run && is "released, and the console away" "sha-${fourth::12}" "$(version)"
rm "$FAKE/database-away"

# --- The mail server, changed in the console (P3.47) -----------------------------------------------
say "The mail server: only when the console asks, with the login service's token and no setting"
echo 'AUTH_ISSUER=https://auth.example' >>"$root/.env"
run && [ ! -e "$FAKE/mail-runs" ] || die "the tools image was started for nothing"
touch "$FAKE/mail-old" && echo changed >"$FAKE/mail"
run && [ ! -e "$FAKE/mail-runs" ] || die "a database without the function was asked"
rm "$FAKE/mail-old"
run && is "changed" "$(version) https://auth.example" "$(cat "$FAKE/mail-runs")"
grep -q "mail server is changed" "$work/output" || die "not told"
echo taken_back >"$FAKE/mail"
run && grep -q "both are as they were" "$work/output" || die "a change taken back was not told"
touch "$FAKE/zitadel-away"
run && is "without the login service" 2 "$(lines "$FAKE/mail-runs")"
grep -q "is tried again" "$work/output" || die "not told that it is tried again"
rm "$FAKE/zitadel-away"
(
  exec {held}>>"$root/.local/deploy.lock"
  flock "$held"
  run && is "not during an update" 2 "$(lines "$FAKE/mail-runs")"
)
rm "$FAKE/mail"

# --- 2. Production: only what an operator asks for, and only what holds ----------------------------
say "Production: the releases that are offered"
git -C "$origin" tag v0.9.0 "$first"
signed v0.9.0 tags/v0.9.0 "$first"
echo 'UPDATE people SET x = 1;' >"$origin/packages/db/migrations/0001_x.sql"
commit fifth >/dev/null
release v1.1.0 --annotate --message $'Faster lists\n\nAnd a new "help" page; $(touch pwned)'
commit sixth >/dev/null
release v1.2.0
git -C "$origin" tag v1.3.0 # Not signed at all.
commit seventh >/dev/null
git -C "$origin" tag v1.4.0
signed v1.4.0 heads/main # Signed, but not as this release.
commit eighth >/dev/null
git -C "$origin" tag v1.5.0
signed v1.5.0 tags/v1.5.0 "$first" # Built from something else.
git -C "$origin" checkout --quiet -b other "$first"
commit elsewhere >/dev/null
release v1.6.0 # Not a part of main.
git -C "$origin" tag v2.0.0-rc.1
git -C "$origin" checkout --quiet main

git -C "$root" checkout --quiet --detach v1.0.0
installation v1.0.0 false true
: >"$FAKE/deployed"
echo https://test.example >"$root/.local/test-server-url"
of() { git -C "$origin" rev-parse "$1^{commit}"; }
answer() {
  jq -n --arg commit "$1" '{version: "sha-0123456789ab", commit: $commit, updatedAt: "2026-12-01T10:00:00.123Z",
    last: {version: "sha-0123456789ab", result: "ok", finishedAt: "2026-12-01T10:00:00.123Z"}}' >"$FAKE/test-server"
}
# seen DAYS_AGO_FROM DAYS_AGO_TO COMMIT: a line every hour, as remember() writes.
seen() {
  local at
  for ((at = $(date +%s) - $1 * 86400; at < $(date +%s) - $2 * 86400; at += 3600)); do
    echo "$at $(of "$3")" >>"$root/.local/test-server-seen"
  done
}
forget() { rm -f "$root/.local/test-server-seen" "$root/.local/server-updates.json"; }
look() {
  rm -f "$root/.local/server-updates.json"
  run
}
answer "$(of v1.2.0)"
seen 10 3 v1.1.0
seen 3 0 v1.2.0
look
is offered "v1.5.0 false,v1.4.0 false,v1.3.0 false,v1.2.0 true" \
  "$(reported '[.releases[] | "\(.version) \(.signed)"] | join(",")')"
is "the test server" "sha-0123456789ab 2026-12-01T10:00:00Z" "$(reported '.testServer | "\(.version) \(.updatedAt)"')"
is "its update" "test ok" "$(reported '.updates[0] | "\(.server) \(.result)"')"
is nothing 0 "$(lines "$FAKE/deployed")"
[ -z "$(git -C "$root" status --porcelain)" ] || die "the checkout has changed"

# The five newest hide v1.1.0 here: without the ones that are not real.
git -C "$origin" tag --delete v1.5.0 v1.6.0 >/dev/null
git -C "$root" tag --delete v1.5.0 v1.6.0 >/dev/null
look
is "v1.1.0" 'Faster lists||And a new "help" page; $(touch pwned) 1 true' \
  "$(reported '.releases[] | select(.version == "v1.1.0") | "\(.notes | gsub("\n"; "|")) \(.migrations) \(.large)"')"
days() { reported ".releases[] | select(.version == \"$1\") | .testedSince | if . then ((now - fromdate) / 86400 | round) else . end"; }
is "days of v1.1.0" 10 "$(days v1.1.0)"
is "days of v1.2.0" 3 "$(days v1.2.0)"

say "A week without a break, by this machine's own clock"
forget && seen 10 5 v1.1.0 && seen 3 0 v1.1.0 && look
is "after a gap" 3 "$(days v1.1.0)"
forget && seen 10 4 v1.1.0 && seen 4 3 v1.0.0 && seen 3 0 v1.1.0 && look
is "after it ran something older" 3 "$(days v1.1.0)"
forget && seen 10 2 v1.1.0 && rm "$FAKE/test-server" && look
is "silent for two days" null "$(days v1.1.0)"
is "does not answer" false "$(reported .testServer.answers)"
for lie in '{"version": "x; id", "commit": "x"}' 'no json' '{"version": 1}' \
  '{"version": "v1.1.0", "commit": "'"$(printf 'f%.0s' {1..40})"'", "updatedAt": "2026-99-99T10:00:00Z", "last": {"version": "$(id)", "result": "ok", "finishedAt": "2026-12-01T10:00:00Z"}}'; do
  forget && printf '%s' "$lie" >"$FAKE/test-server" && look
  is "a lie" null "$(days v1.1.0)"
done

id=01234567-89ab-7def-8123-456789abcdef
ask() {
  : >"$FAKE/progress"
  rm -f "$root/.local/console-update"
  echo "$id $1 ${2:-f} ${3:-waiting}" >"$FAKE/request"
  # A request of the wrong form fails the run; the checks say what came of it.
  try || true
  : >"$FAKE/request"
}
last() { tail -n 1 "$FAKE/progress"; }
forget && answer "$(of v1.2.0)" && seen 10 3 v1.1.0 && seen 3 0 v1.2.0

say "A request with anything but a version in it"
for hostile in main HEAD --build -h 'v1.1.0;id' '$(id)' '`id`' 'v1.1.0/../..' v1.1 v1.1.0-rc.1 'v1.1.0 --build' sha-0123456789ab; do
  ask "$hostile"
  is "$hostile" "" "$(cat "$FAKE/progress")"
done
id="x'; DROP" ask v1.1.0
is "the ID" "" "$(cat "$FAKE/progress")"
id=01234567-89ab-7def-8123-456789abcdef
say "A request for what may not be installed, urgent or not"
for urgent in f t; do
  ask v9.9.9 "$urgent" && is unknown "refused unknown_release" "$(last)"
  ask v0.9.0 "$urgent" && is older "refused not_newer" "$(last)"
  ask v1.0.0 "$urgent" && is "the same" "refused not_newer" "$(last)"
  ask v1.3.0 "$urgent" && is "not signed" "refused no_images" "$(last)"
  ask v1.4.0 "$urgent" && is "main's signature" "refused unsigned" "$(last)"
done
git -C "$origin" tag v1.5.0 main && git -C "$origin" tag v1.6.0 other
ask v1.5.0 t && is "another commit's images" "refused unsigned" "$(last)"
ask v1.6.0 t && is "not a part of main" "refused not_newer" "$(last)"
ask v1.2.0 && is "three days" "refused not_tested" "$(last)"
bash "$root/scripts/server-updates.sh" hold >/dev/null
ask v1.1.0 && is "on hold" "refused on_hold" "$(last)"
bash "$root/scripts/server-updates.sh" release >/dev/null
is "none of them was installed" 0 "$(lines "$FAKE/deployed")"

say "What may be installed is, with its steps"
(
  exec {held}>>"$root/.local/deploy.lock"
  flock "$held"
  ask v1.1.0 && is "somebody else's turn" waiting "$(last)"
)
: >"$FAKE/deployed" && : >"$root/.local/console-updates-started"
touch "$FAKE/deploy-fails"
ask v1.1.0 && is "one that fails" rolled_back "$(last)"
rm "$FAKE/deploy-fails"
is version v1.0.0 "$(version)"
ask v1.1.0
is steps "running checking,running images,running backup,running migrating,running starting,ok" \
  "$(paste -sd, "$FAKE/progress")"
is version v1.1.0 "$(version)"
is deploy.sh "v1.1.0 --pull | true $(of v1.1.0)" "$(tail -n 1 "$FAKE/deployed")"
is "offered afterwards" "" "$(reported '[.releases[] | select(.version == "v1.1.0") | .version] | join(",")')"
ask v1.1.0 && is "again" "refused not_newer" "$(last)"
say "An urgent one without the week, and no more than three a day"
ask v1.2.0 t && is urgent ok "$(last)"
ask v1.4.0 t && is "the fourth" "refused too_many" "$(last)"

say "A run that was cut off is told as it went"
echo "$id $(($(date +%s) - 60))" >"$work/cut-off"
: >"$FAKE/progress" && cp "$work/cut-off" "$root/.local/console-update"
echo "$id v1.2.0 t running" >"$FAKE/request"
run && is "finished" ok "$(last)"
echo "$id v1.4.0 t running" >"$FAKE/request"
run && is "not finished" failed "$(last)"
: >"$FAKE/request"
[ -z "$(find "$work" -name pwned)" ] || die "a text was run as a command"

say "With a key on the server, only what it has approved (S.7)"
export LAGANDA_SYSROOT="$work/sys"
echo 'PUBLIC_WEB_URL=https://club.example' >>"$root/.env"
# shellcheck source=lib/common.sh
(
  . "$source_root/scripts/lib/common.sh"
  # shellcheck source=lib/approval.sh
  . "$source_root/scripts/lib/approval.sh"
  # shellcheck source=lib/test-passkey.sh
  . "$source_root/scripts/lib/test-passkey.sh"
  before_approval="$(version)"
  commit ninth >/dev/null
  release v1.7.0
  : >"$root/.local/console-updates-started" && : >"$FAKE/deployed"
  git -C "$root" fetch --quiet --tags origin main
  export LAGANDA_ROOT="$root" LAGANDA_ENV_FILE="$root/.env"
  passkey phone club.example >"$work/key"
  { cat "$work/key" && echo Phone; } | bash "$source_root/scripts/approval-keys.sh" add >/dev/null
  unset LAGANDA_ROOT LAGANDA_ENV_FILE
  rm -f "$root/.local/server-updates.json"
  ask v1.7.0 t && is "no yes at all" "refused not_approved" "$(last)"
  is "told to the console" "true Phone" "$(reported '.approval | "\(.on) \(.keys[0].name)"')"
  is "its commit" "$(of v1.7.0)" "$(reported '.releases[] | select(.version == "v1.7.0") | .commit')"
  yes_from phone club.example v1.7.0 "$(of v1.2.0)" >"$FAKE/approval"
  ask v1.7.0 t && is "for another commit" "refused not_approved" "$(last)"
  at="$(date -u --date '2 hours ago' +%FT%TZ)" yes_from phone club.example v1.7.0 "$(of v1.7.0)" >"$FAKE/approval"
  ask v1.7.0 t && is "two hours old" "refused approval_expired" "$(last)"
  is "nothing was started" "0 $before_approval" "$(lines "$FAKE/deployed") $(version)"
  yes_from phone club.example v1.7.0 "$(of v1.7.0)" >"$FAKE/approval"
  touch "$FAKE/deploy-fails"
  ask v1.7.0 t && is "approved, and it did not start" rolled_back "$(last)"
  rm "$FAKE/deploy-fails"
  id=0199a000-0000-7000-8000-00000000000f
  echo "$id v1.7.0 t waiting" >"$FAKE/request" && : >"$FAKE/progress"
  run && is "the same yes for another request" "refused not_approved" "$(last)"
  at="$(date -u --date '1 minute ago' +%FT%TZ)" yes_from phone club.example v1.7.0 "$(of v1.7.0)" >"$FAKE/approval"
  ask v1.7.0 t && is approved ok "$(last)" && is version v1.7.0 "$(version)"
)
unset LAGANDA_SYSROOT
: >"$FAKE/request"

# --- 3. The small apps' server ---------------------------------------------------------------------
say "The small apps: only a change of theirs, when it is green"
git clone --quiet "$origin" "$SMALL"
small_try() { bash "$SMALL/experiments/tournament/server/auto-update.sh" "$@" >"$work/output" 2>&1; }
small() { small_try "$@" || die "auto-update.sh $* failed"; }
at() { git -C "$SMALL" rev-parse HEAD; }
start="$(at)"
echo x >"$origin/other" && commit "something else" >/dev/null && green
small run && is "nothing of theirs" "$start" "$(at)"
echo x >"$origin/experiments/a" && a="$(commit "a change")"
small run && is "not green yet" "$start" "$(at)"
green && small hold && small run && is "on hold" "$start" "$(at)"
small release && small run && is updated "$a" "$(at)"
is started "$a --detach --build tournament caddy" "$(cat "$FAKE/started" | xargs)"
say "One that does not answer: the one before"
touch "$origin/experiments/broken" && commit broken >/dev/null && green
export TOURNAMENT_READY_TIMEOUT=0
if small_try run; then die "a failure is said"; fi
is "back" "$a" "$(at)"
is "it runs" "$a" "$(tail -n 1 "$FAKE/started" | cut -d' ' -f1)"
before="$(lines "$FAKE/started")"
small run && is "not again" "$before" "$(lines "$FAKE/started")"
say "One that would leave the data behind is not started"
rm "$origin/experiments/broken"
sed -i s/tournament_data/data/ "$origin/experiments/storage.json" && commit "moves the data" >/dev/null && green
small run && is "not started" "$a $before" "$(at) $(lines "$FAKE/started")"
if grep -Eq ' (down|rm|volume) ' "$FAKE/started"; then die "a volume was touched"; fi
say "The updates work"
