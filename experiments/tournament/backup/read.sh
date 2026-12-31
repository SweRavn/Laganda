#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The small apps' backups on your own computer (README.md, "Backup"). Needs
# Docker. Never on the server: it reads the private key.
#
#   read.sh keys FILE                 a new pair of keys: the private one in FILE,
#                                     the public one is shown
#   read.sh list
#   read.sh check [RUN]               can the newest one (or RUN) be read back?
#   read.sh fetch DIR [RUN]           reads it back into DIR
#
# From the environment or ./reader.env: BACKUP_S3_ENDPOINT, _REGION, _BUCKET and
# a key that may read (_ACCESS_KEY_ID, _SECRET_ACCESS_KEY); BACKUP_S3_PATH_STYLE
# and BACKUP_AS_OF (a time: the bucket as it was then) when needed. The private
# key is the file BACKUP_KEY, or ./key.txt.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
image=laganda-apps-backup
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}
build() { docker build --quiet --tag "$image" "$here" >/dev/null; }
# As yourself, so that what is written is yours.
run() { docker run --rm --user "$(id -u):$(id -g)" "$@"; }

case "${1:-}" in
  keys)
    [ -n "${2:-}" ] || die "usage: read.sh keys FILE"
    [ ! -e "$2" ] || die "$2 is there already"
    build
    (umask 077 && run "$image" age-keygen 2>/dev/null >"$2")
    printf 'The public key, for BACKUP_RECIPIENTS on the server:\n'
    sed -n 's/^# public key: //p' "$2"
    ;;
  list | check | fetch)
    command=$1 out=""
    shift
    args=()
    if [ "$command" = fetch ]; then
      [ -n "${1:-}" ] || die "usage: read.sh fetch DIR [RUN]"
      mkdir -p "$1"
      out="$(cd "$1" && pwd)"
      shift
      args=(--volume "$out:/out")
    fi
    if [ "$command" != list ]; then
      key=${BACKUP_KEY:-key.txt}
      [ -f "$key" ] || die "the private key is not at $key (BACKUP_KEY)"
      args+=(--volume "$(cd "$(dirname "$key")" && pwd)/$(basename "$key"):/key:ro" --env BACKUP_IDENTITY_FILE=/key)
    fi
    [ ! -f reader.env ] || args+=(--env-file reader.env)
    for name in ENDPOINT REGION BUCKET ACCESS_KEY_ID SECRET_ACCESS_KEY PATH_STYLE; do
      name=BACKUP_S3_$name
      [ -z "${!name:-}" ] || args+=(--env "$name")
    done
    [ -z "${BACKUP_AS_OF:-}" ] || args+=(--env BACKUP_AS_OF)
    build
    # An empty list is an error in the bash of a Mac.
    run ${args[@]+"${args[@]}"} "$image" apps-backup "$command" ${out:+/out} "$@"
    ;;
  *)
    awk 'NR > 2 && /^set -euo/ { exit } NR > 2' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
