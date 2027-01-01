# SPDX-License-Identifier: AGPL-3.0-only
# shellcheck shell=bash
# A passkey for the tests: real keys and signatures, made as an authenticator
# and a browser make them (WebAuthn level 3, 6.1 and 7.2). Sourced by
# test-approval.sh and test-server-updates.sh, after lib/approval.sh.

# passkey NAME SERVER [CURVE]: makes the key and prints the console's text.
passkey() {
  openssl ecparam -name "${3:-prime256v1}" -genkey -noout -out "$work/$1.pem"
  printf 'laganda-key-1 %s %s %s\n' "$2" "$(printf 'id of %s' "$1" | to_base64url)" \
    "$(openssl pkey -in "$work/$1.pem" -pubout -outform DER | to_base64url)"
}

# yes_from NAME SERVER VERSION COMMIT: what the web would send. What differs from a
# right one is given by name: at, origin, type, flags (hex), rp, text_server, cross.
yes_from() {
  local name="$1" server="$2" version="$3" commit="$4" time challenge client auth
  time="${at:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
  challenge="$(printf 'laganda approval 1\nserver %s\nversion %s\ncommit %s\ntime %s\n' \
    "${text_server:-$server}" "$version" "$commit" "$time" | openssl dgst -sha256 -binary | to_base64url)"
  client="$(jq -nc --arg type "${type:-webauthn.get}" --arg challenge "$challenge" \
    --arg origin "${origin_said:-https://$server}" --argjson crossOrigin "${cross:-false}" '$ARGS.named')"
  auth="$work/auth"
  printf '%s' "${rp:-$server}" | openssl dgst -sha256 -binary >"$auth"
  # shellcheck disable=SC2059 # The byte is written as \xNN.
  printf "\\x${flags:-05}\\x00\\x00\\x00\\x00" >>"$auth"
  printf '%s' "$client" | openssl dgst -sha256 -binary | cat "$auth" - >"$work/to-sign"
  jq -nc --arg credentialId "$(printf 'id of %s' "$name" | to_base64url)" \
    --arg authenticatorData "$(to_base64url <"$auth")" \
    --arg clientData "$(printf '%s' "$client" | to_base64url)" \
    --arg signature "$(openssl dgst -sha256 -sign "$work/$name.pem" "$work/to-sign" | to_base64url)" \
    --arg time "$time" '$ARGS.named'
}
