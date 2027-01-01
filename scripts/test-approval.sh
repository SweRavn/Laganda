#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Test of the approval of versions (S.7, ADR 0110): scripts/approval-keys.sh and
# scripts/lib/approval.sh, with real keys and signatures in a temporary
# directory. That the server obeys it: scripts/test-server-updates.sh.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export LAGANDA_SYSROOT="$work/sys" LAGANDA_ROOT="$work/root" LAGANDA_ENV_FILE="$work/root/.env"
mkdir -p "$work/root"
echo 'PUBLIC_WEB_URL="https://club.example"' >"$LAGANDA_ENV_FILE"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
# shellcheck source=lib/approval.sh
. "$here/lib/approval.sh"
# shellcheck source=lib/test-passkey.sh
. "$here/lib/test-passkey.sh"

failed() {
  printf 'FAILED: %s\n' "$*" >&2
  exit 1
}
is() { [ "$2" = "$3" ] || failed "$1: expected \"$2\", got \"$3\""; }
keys() { bash "$here/approval-keys.sh" "$@" 2>&1; }
server=club.example version=v1.2.0 commit=0123456789012345678901234567890123456789

say "The keys"
is "none" '{"on":false,"keys":[]}' "$(approval_json | jq -c .)"
phone="$(passkey phone $server)"
printf '%s\nPhone\n' "$phone" | keys add | grep -q "add a second one" || failed "no advice about a second key"
is "one key" "true Phone" "$(approval_json | jq -r '"\(.on) \(.keys[0].name)"')"
is "its mode" 644 "$(stat --format %a "$APPROVAL_KEYS")"
refused_key() {
  if printf '%s\nAnother\n' "$2" | keys add >"$work/output"; then failed "$1 was added"; fi
  grep -q "$3" "$work/output" || failed "$1: $(cat "$work/output")"
}
refused_key "the same key" "$phone" "here already"
refused_key "another server's" "$(passkey other other.example)" "is for other.example"
refused_key "another curve" "$(passkey curve $server secp384r1)" "another device"
refused_key "no key" "laganda-key-1 $server abc abc" "another device"
refused_key "something else" "hello" "not the text"
refused_key "a name with signs" "$(passkey signs $server)"$'\n$(touch pwned)' "a name has letters"
printf '%s\nA spare key, in the safe\n' "$(passkey spare $server)" | keys add >/dev/null
is "two keys" 2 "$(approval_json | jq '.keys | length')"

say "A right yes, from either"
allowed() { is "$1" "" "$(approval_refusal "$version" "$commit" "$2")"; }
refused() { is "$1" "${3:-not_approved}" "$(approval_refusal "$version" "$commit" "$2")"; }
right="$(yes_from phone $server $version $commit)"
allowed "the phone" "$right"
allowed "the spare" "$(yes_from spare $server $version $commit)"
allowed "more flags" "$(flags=1d yes_from phone $server $version $commit)"

say "Everything else is a no"
refused "another version" "$(yes_from phone $server v1.2.1 $commit)"
refused "another commit" "$(yes_from phone $server $version "${commit/0/1}")"
refused "another server in the text" "$(text_server=other.example yes_from phone $server $version $commit)"
refused "another server's passkey" "$(rp=other.example yes_from phone $server $version $commit)"
refused "another page" "$(origin_said=https://evil.example yes_from phone $server $version $commit)"
refused "without encryption" "$(origin_said=http://$server yes_from phone $server $version $commit)"
refused "in another page's frame" "$(cross=true yes_from phone $server $version $commit)"
refused "a passkey being made" "$(type=webauthn.create yes_from phone $server $version $commit)"
refused "nobody there" "$(flags=04 yes_from phone $server $version $commit)"
refused "nobody recognised" "$(flags=01 yes_from phone $server $version $commit)"
refused "a key that is not here" "$(yes_from signs $server $version $commit)"
refused "one key said to be another" \
  "$(yes_from signs $server $version $commit | jq -c --argjson right "$right" '.credentialId = $right.credentialId')"
refused "too old" "$(at="$(date -u --date '61 minutes ago' +%FT%TZ)" yes_from phone $server $version $commit)" approval_expired
refused "from the future" "$(at="$(date -u --date '10 minutes' +%FT%TZ)" yes_from phone $server $version $commit)" approval_expired
allowed "a clock a little ahead" "$(at="$(date -u --date '2 minutes' +%FT%TZ)" yes_from phone $server $version $commit)"
refused "another time than the signed one" "$(jq -c '.time = "2026-01-01T00:00:00Z"' <<<"$right")"
refused "no such day" "$(at=2027-02-31T00:00:00Z yes_from phone $server $version $commit)"
for part in authenticatorData clientData signature; do
  refused "a changed $part" "$(jq -c --arg p $part '.[$p] |= (if .[4:5] == "A" then .[:4] + "B" + .[5:] else .[:4] + "A" + .[5:] end)' <<<"$right")"
  refused "a short $part" "$(jq -c --arg p $part '.[$p] |= .[:20]' <<<"$right")"
  refused "no $part" "$(jq -c --arg p $part 'del(.[$p])' <<<"$right")"
  refused "$part with a space" "$(jq -c --arg p $part '.[$p] += " x"' <<<"$right")"
done
for nothing in '' null '{}' '[]' '"yes"' 'not json' "$(head -c 9000 /dev/zero | tr '\0' a)"; do
  refused "\"${nothing:0:10}\"" "$nothing"
done
mv "$APPROVAL_KEYS" "$work/kept" && : >"$APPROVAL_KEYS"
refused "an empty file of keys" "$right"
is "and approval is on" true "$(approval_json | jq .on)"
mv "$work/kept" "$APPROVAL_KEYS"
sed -i 's|^PUBLIC.*|PUBLIC_WEB_URL=https://club.example:8443|' "$LAGANDA_ENV_FILE"
refused "another port" "$right"
allowed "its own port" "$(origin_said=https://$server:8443 yes_from phone $server $version $commit)"

say "Keys are taken away one by one"
first="$(approval_json | jq -r '.keys[0].fingerprint')"
if keys remove 0000000000000000 >/dev/null; then failed "a key that is not there"; fi
# shellcheck disable=SC2086 # As somebody types it, with the spaces.
keys remove $first >/dev/null
refused "a key that is gone" "$(origin_said=https://$server:8443 yes_from phone $server $version $commit)"
allowed "the one that is left" "$(origin_said=https://$server:8443 yes_from spare $server $version $commit)"
keys remove "$(approval_json | jq -r '.keys[0].fingerprint')" | grep -q "without approval" || failed "not told"
if approval_on; then failed "on without keys"; fi
[ ! -e pwned ] || failed "a text was run as a command"
say "Approval works"
