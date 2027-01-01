# SPDX-License-Identifier: AGPL-3.0-only
# shellcheck shell=bash
# Has whoever runs this server said yes to exactly this version? (S.7, ADR
# 0110.) The yes is the signature of a passkey made in the console; the keys
# are in a file that only root changes (scripts/approval-keys.sh). Sourced by
# server-updates.sh and approval-keys.sh. Trusts nothing that comes from the
# web or the database: what is signed is made again here.

APPROVAL_KEYS="${LAGANDA_SYSROOT:-}/etc/laganda/approval-keys"
APPROVAL_SECONDS=3600 # How old a yes may be.
APPROVAL_AHEAD=300    # How much the operator's clock may be ahead.
# One key on each line: <name> <added> <credential ID> <public key>, with tabs
# between; the last two as the browser gives them, in base64url.
B64URL='^[A-Za-z0-9_-]+$'

# On as soon as the file is there, also when nobody can read it: then nothing
# is approved.
approval_on() { [ -e "$APPROVAL_KEYS" ]; }

# base64url on stdin to bytes.
unbase64url() {
  local text
  text="$(tr -d '\n' | tr '_-' '/+')"
  while [ $((${#text} % 4)) -ne 0 ]; do text+="="; done
  printf '%s' "$text" | openssl base64 -d -A
}
to_base64url() { openssl base64 -A | tr '/+' '_-' | tr -d '='; }
hex() { od -An -v -tx1 | tr -d ' \n'; }

# The web's address as a browser says it, and its name without the port.
approval_origin() {
  local url
  url="$(env_get PUBLIC_WEB_URL)"
  url="${url%/}"
  printf '%s' "${url%:443}"
}
approval_server() {
  local name
  name="$(approval_origin)"
  name="${name#*://}"
  printf '%s' "${name%%[:/]*}"
}

approval_text() {
  printf 'laganda approval 1\nserver %s\nversion %s\ncommit %s\ntime %s\n' \
    "$(approval_server)" "$1" "$2" "$3"
}

# What a person compares: the first 16 hex digits of the key's SHA-256.
key_fingerprint() {
  unbase64url <<<"$1" | openssl dgst -sha256 -r | cut -c1-16 | sed 's/..../& /g; s/ $//'
}

# The keys without the keys, for the console.
approval_json() {
  approval_on || {
    echo '{"on": false, "keys": []}'
    return 0
  }
  while IFS=$'\t' read -r name added id key; do
    [ -n "$key" ] || continue
    jq -nc --arg name "$name" --arg addedAt "$added" --arg id "$id" --arg fingerprint "$(key_fingerprint "$key")" \
      '$ARGS.named'
  done < <(cat "$APPROVAL_KEYS" 2>/dev/null) | jq -sc '{on: true, keys: .}'
}

# approval_refusal VERSION COMMIT APPROVAL: nothing when it holds, otherwise
# not_approved or approval_expired. APPROVAL is JSON from the database:
# {credentialId, authenticatorData, clientData, signature, time}.
approval_refusal() {
  local version="$1" commit="$2" approval="$3" dir answer=not_approved
  [ "${#approval}" -le 8000 ] || {
    echo not_approved
    return 0
  }
  dir="$(mktemp -d)"
  if check_signature "$version" "$commit" "$approval" "$dir" 2>/dev/null; then
    answer="$(check_time "$approval" "$dir")"
  fi
  rm -rf "$dir"
  [ -z "$answer" ] || echo "$answer"
}

check_signature() {
  local version="$1" commit="$2" approval="$3" dir="$4"
  local id auth client signature at key flags challenge value
  # Exactly five texts, each in the letters it may have.
  read -r id auth client signature at <<<"$(jq -er '
    [.credentialId, .authenticatorData, .clientData, .signature, .time]
    | select(all(.[]; type == "string" and length > 0 and (test("\\s") | not))) | join(" ")' <<<"$approval")"
  for value in "$id" "$auth" "$client" "$signature"; do [[ "$value" =~ $B64URL ]] || return 1; done
  [[ "$at" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || return 1
  key="$(awk -F '\t' -v id="$id" '$3 == id { print $4; exit }' "$APPROVAL_KEYS")"
  [[ "$key" =~ $B64URL ]] || return 1

  unbase64url <<<"$auth" >"$dir/signed"
  unbase64url <<<"$client" >"$dir/client"
  unbase64url <<<"$signature" >"$dir/signature"
  unbase64url <<<"$key" | openssl pkey -pubin -inform DER -out "$dir/key.pem" || return 1

  # What the browser says it signed: this text, on this page, and nobody else's.
  challenge="$(approval_text "$version" "$commit" "$at" | openssl dgst -sha256 -binary | to_base64url)"
  jq -e --arg challenge "$challenge" --arg origin "$(approval_origin)" '
    .type == "webauthn.get" and .challenge == $challenge and .origin == $origin and (.crossOrigin // false) == false' \
    "$dir/client" >/dev/null || return 1

  # The authenticator's own words: for this name (32 bytes), and that a person
  # was there (1) and was recognised (4).
  [ "$(stat --format %s "$dir/signed")" -ge 37 ] || return 1
  [ "$(head -c 32 "$dir/signed" | hex)" = "$(printf '%s' "$(approval_server)" | openssl dgst -sha256 -binary | hex)" ] ||
    return 1
  flags="$((16#$(head -c 33 "$dir/signed" | tail -c 1 | hex)))"
  [ $((flags & 5)) -eq 5 ] || return 1

  openssl dgst -sha256 -binary "$dir/client" >>"$dir/signed"
  openssl dgst -sha256 -verify "$dir/key.pem" -signature "$dir/signature" "$dir/signed" >/dev/null
}

check_time() {
  local at now
  at="$(date -u --date "$(jq -r .time <<<"$1")" +%s 2>/dev/null)" || {
    echo not_approved
    return 0
  }
  now="$(date +%s)"
  if [ $((now - at)) -gt "$APPROVAL_SECONDS" ] || [ $((at - now)) -gt "$APPROVAL_AHEAD" ]; then
    echo approval_expired
  fi
}
