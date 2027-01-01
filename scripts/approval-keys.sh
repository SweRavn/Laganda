#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The passkeys that say yes to a new version of this server (S.7, ADR 0110;
# docs/operations/production.md, "Approving a version"). With at least one key
# here the server installs only what one of them has approved. Only root changes
# them, logged in to the server: the web can read their names and nothing else.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/approval-keys.sh <command>

  sudo scripts/approval-keys.sh add     asks for the text that the console shows
                                        under "Make a passkey for approval"
  scripts/approval-keys.sh list
  sudo scripts/approval-keys.sh remove <fingerprint>
                 without the last key, versions are installed without approval
EOF
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
# shellcheck source=lib/approval.sh
. "$here/lib/approval.sh"

must_be_root() {
  [ "$(id -u)" = 0 ] || [ -n "${LAGANDA_SYSROOT:-}" ] || die "run it with sudo"
}
# The whole file at once: a run that is cut off leaves the one before.
write_keys() {
  chmod 644 "$1"
  mv "$1" "$APPROVAL_KEYS"
}

add() {
  local text mark server id key name dir new
  must_be_root
  say "In the console, \"Updates of the server\": make a passkey for approval, and paste the text here"
  read -r text
  read -r mark server id key _ <<<"$text"
  [ "$mark" = laganda-key-1 ] && [[ "$id" =~ $B64URL && "$key" =~ $B64URL ]] &&
    [ "${#id}" -le 1400 ] && [ "${#key}" -le 400 ] || die "this is not the text from the console"
  [ "$server" = "$(approval_server)" ] || die "the passkey is for $server, and this server is $(approval_server)"
  dir="$(mktemp -d)"
  if ! unbase64url <<<"$key" | openssl pkey -pubin -inform DER -noout -text >"$dir/key" 2>/dev/null ||
    ! grep -q "prime256v1" "$dir/key"; then
    rm -rf "$dir"
    die "a key of this kind cannot be used: try another device"
  fi
  rm -rf "$dir"
  if approval_on && awk -F '\t' -v id="$id" -v key="$key" '$3 == id || $4 == key { found = 1 } END { exit !found }' "$APPROVAL_KEYS"; then
    die "the key is here already"
  fi
  say "Its fingerprint: $(key_fingerprint "$key")"
  say "It must be the one the console shows. Give the key a name (whose, and which device):"
  read -r name
  [[ "$name" =~ ^[[:alnum:]][[:alnum:]\ .,_-]{0,59}$ ]] || die "a name has letters, digits, spaces and . , _ - (60 at most)"
  install -d -m 755 "$(dirname "$APPROVAL_KEYS")"
  new="$(mktemp "$APPROVAL_KEYS.XXXXXX")"
  if approval_on; then cat "$APPROVAL_KEYS" >"$new"; fi
  printf '%s\t%s\t%s\t%s\n' "$name" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$id" "$key" >>"$new"
  write_keys "$new"
  say "Added. From now on a version is installed only when one of these has approved it:"
  list
  [ "$(wc -l <"$APPROVAL_KEYS")" -gt 1 ] || warn "add a second one, on another device, in case this one is lost"
}

list() {
  approval_on || {
    say "No keys: versions are installed without approval"
    return 0
  }
  approval_json | jq -r '.keys[] | "\(.fingerprint)  \(.addedAt[:10])  \(.name)"'
}

remove() {
  local wanted new left
  must_be_root
  wanted="$(tr -d ' ' <<<"$*")"
  [[ "$wanted" =~ ^[0-9a-f]{16}$ ]] || die "remove <fingerprint>, as list shows it"
  approval_on || die "there are no keys"
  new="$(mktemp "$APPROVAL_KEYS.XXXXXX")"
  while IFS=$'\t' read -r name added id key; do
    [ "$(key_fingerprint "$key" | tr -d ' ')" = "$wanted" ] || printf '%s\t%s\t%s\t%s\n' "$name" "$added" "$id" "$key"
  done <"$APPROVAL_KEYS" >"$new"
  left="$(wc -l <"$new")"
  if [ "$left" -eq "$(wc -l <"$APPROVAL_KEYS")" ]; then
    rm -f "$new"
    die "no key with that fingerprint"
  fi
  if [ "$left" -eq 0 ]; then
    rm -f "$new" "$APPROVAL_KEYS"
    warn "that was the last key: versions are now installed without approval"
  else
    write_keys "$new"
    list
  fi
}

command="${1:-}"
[ "$#" -eq 0 ] || shift
case "$command" in
  add) add ;;
  list) list ;;
  remove) remove "$@" ;;
  -h | --help) usage ;;
  *) usage >&2 && exit 1 ;;
esac
