#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The small apps' backup (README.md, "Backup"): what the server writes away it
# can neither read nor delete, as Laganda's vault (ADR 0074).
#
#   nightly            writes once a day, after 02 UTC (what the container does)
#   write              writes now
#   list               the backups there are, oldest first
#   check [RUN]        reads the newest one (or RUN) back and looks through it
#   fetch DIR [RUN]    the same, and leaves it in DIR
#
# In the bucket:
#   runs/<run>.tar.age             tournaments, training banks and which pictures they have
#   pictures/<month>/<run>.tar.age the pictures: all once a month, then new ones
# Feedback is left out: everything in it is gone after ten days, and so it stays.
# "check" and "fetch" need the private key and are for another machine.
set -euo pipefail
umask 077

DATA=${DATA_DIR:-/data}
STATE=$DATA/backup
WORK=""
trap '[ -z "$WORK" ] || rm -rf "$WORK"' EXIT

log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "$*"
  exit 1
}

setup() {
  local endpoint=${BACKUP_S3_ENDPOINT:?BACKUP_S3_ENDPOINT is not set}
  case "$endpoint" in http://* | https://*) ;; *) endpoint="https://$endpoint" ;; esac
  export RCLONE_CONFIG_AWAY_TYPE=s3 RCLONE_CONFIG_AWAY_PROVIDER=Other \
    RCLONE_CONFIG_AWAY_ENDPOINT="$endpoint" \
    RCLONE_CONFIG_AWAY_REGION="${BACKUP_S3_REGION:?BACKUP_S3_REGION is not set}" \
    RCLONE_CONFIG_AWAY_FORCE_PATH_STYLE="${BACKUP_S3_PATH_STYLE:-false}" \
    RCLONE_CONFIG_AWAY_ACCESS_KEY_ID="${BACKUP_S3_ACCESS_KEY_ID:?BACKUP_S3_ACCESS_KEY_ID is not set}" \
    RCLONE_CONFIG_AWAY_SECRET_ACCESS_KEY="${BACKUP_S3_SECRET_ACCESS_KEY:?BACKUP_S3_SECRET_ACCESS_KEY is not set}"
  AWAY="away:${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is not set}"
  RCLONE=(rclone --config /dev/null --s3-no-check-bucket --retries 3)
  # The bucket as it was then, should somebody have written over it since.
  [ -z "${BACKUP_AS_OF:-}" ] || RCLONE+=(--s3-version-at "$BACKUP_AS_OF")
}

# --- writing ---------------------------------------------------------------------------

recipients() {
  AGE=(age --encrypt)
  local key
  for key in ${BACKUP_RECIPIENTS//,/ }; do
    case "$key" in
      AGE-SECRET-KEY-*) die "BACKUP_RECIPIENTS holds a private key: only public keys (age1…) belong on the server" ;;
      age1*) AGE+=(--recipient "$key") ;;
      *) die "BACKUP_RECIPIENTS: not an age public key" ;;
    esac
  done
  [ "${#AGE[@]}" -gt 2 ] || die "BACKUP_RECIPIENTS is not set"
  [ "${#AGE[@]}" -gt 4 ] || log "only one public key: whoever loses its private key loses the backups"
}

# send DIR NAME: the directory as an encrypted archive. By way of the disk, since
# rclone looks at what it has streamed, which this key may not.
send() {
  local out=$WORK/out
  mkdir -p "$out/$(dirname "$2")"
  tar -c -f - -C "$1" . | "${AGE[@]}" --output "$out/$2.tar.age"
  BYTES=$((BYTES + $(wc -c <"$out/$2.tar.age")))
  "${RCLONE[@]}" copy "$out" "$AWAY/" --s3-no-head --no-check-dest --no-traverse
  rm -r "$out"
}

# keep PATH DIR: the file as it is now, without copying it. The server never
# changes a file, it puts a new one in its place. False when it has just been deleted.
keep() {
  mkdir -p "$2/$(dirname "$1")"
  ln "$DATA/$1" "$2/$1" 2>/dev/null || { [ ! -e "$DATA/$1" ] || die "cannot keep a file"; false; }
}

cmd_write() {
  setup
  recipients
  mkdir -p "$STATE"
  exec 9>"$STATE/lock"
  flock -n 9 || die "another backup is being written"
  # Left by one that was cut off; nobody else has the lock.
  rm -rf "$STATE/work"
  WORK=$STATE/work BYTES=0
  mkdir -p "$WORK/run/data" "$WORK/new"
  local run month sent path files=0 new=0
  run=$(date -u +%Y%m%dT%H%M%SZ) month=$(date -u +%Y-%m)

  # Lists first: a search that fails must stop the backup, not make an empty one.
  mkdir -p "$DATA/training"
  (cd "$DATA" && find . training -maxdepth 1 -name '*.json') >"$WORK/files"
  (cd "$DATA" && find training -mindepth 2 -maxdepth 2 -name '*.jpg') | sort >"$WORK/all-pictures"

  while read -r path; do
    if keep "$path" "$WORK/run/data"; then files=$((files + 1)); fi
  done <"$WORK/files"

  # The server cannot look in the bucket, so it remembers what it has sent this
  # month. Another bucket or other keys start over.
  sent=$STATE/sent-$month-$(printf '%s' "$BACKUP_S3_ENDPOINT $BACKUP_S3_BUCKET $BACKUP_RECIPIENTS" | sha256sum | cut -c1-16)
  touch "$sent"
  : >"$WORK/run/pictures"
  while read -r path; do
    if ! grep -qxF "$path" "$sent"; then
      keep "$path" "$WORK/new" || continue
      printf '%s\n' "$path" >>"$WORK/new-paths"
      new=$((new + 1))
    fi
    printf '%s\n' "$path" >>"$WORK/run/pictures"
  done <"$WORK/all-pictures"
  if [ "$new" -gt 0 ]; then
    send "$WORK/new" "pictures/$month/$run"
    cat "$WORK/new-paths" >>"$sent"
  fi
  find "$STATE" -maxdepth 1 -name 'sent-*' ! -name "sent-$month-*" -exec rm -f {} +

  # Last: a run that is there has all it needs.
  printf '%s\n' "$month" >"$WORK/run/month"
  send "$WORK/run" "runs/$run"
  # For /healthz/backup.
  printf '{"at":%s000,"run":"%s","bytes":%s}\n' "$(date +%s)" "$run" "$BYTES" >"$STATE/last.tmp"
  mv "$STATE/last.tmp" "$STATE/last.json"
  log "$run: $files files, $new new pictures, $BYTES bytes"
}

due() {
  [ -f "$STATE/last.json" ] || return 0
  [ "$((10#$(date -u +%H)))" -ge 2 ] &&
    ! grep -q "\"run\":\"$(date -u +%Y%m%d)T" "$STATE/last.json"
}

cmd_nightly() {
  # Said at once and not tonight.
  (setup && recipients)
  while :; do
    if due; then
      # A process of its own: inside an "if" the shell would go on after an error.
      "$0" write || {
        log "it failed; trying again in an hour"
        sleep 3300
      }
    fi
    sleep 300
  done
}

# --- reading (never on the server) -----------------------------------------------------

runs() { "${RCLONE[@]}" lsf --files-only --include '*.tar.age' "$AWAY/runs/" | sed 's/\.tar\.age$//' | sort; }

# unpack NAME DIR
unpack() {
  mkdir -p "$2"
  "${RCLONE[@]}" cat "$AWAY/$1.tar.age" |
    age --decrypt --identity "${BACKUP_IDENTITY_FILE:?BACKUP_IDENTITY_FILE is not set (the private key, never on the server)}" |
    tar -x -f - -C "$2"
}

# read_back DIR [RUN]
read_back() {
  local dir=$1 run=${2:-} month archive path missing=0
  [ -n "$run" ] || run=$(runs | tail -n 1)
  [ -n "$run" ] || die "there is no backup"
  log "reading $run"
  unpack "runs/$run" "$dir"
  month=$(cat "$dir/month")
  [[ "$month" =~ ^[0-9]{4}-[0-9]{2}$ ]] || die "the backup is not whole"
  if [ -s "$dir/pictures" ]; then
    # Up to and with this run's own.
    while read -r archive; do
      [[ "$archive" > "$run" ]] || unpack "pictures/$month/$archive" "$dir/all"
    done < <("${RCLONE[@]}" lsf --files-only "$AWAY/pictures/$month/" | sed 's/\.tar\.age$//' | sort)
    # Only what was there then: others had been deleted.
    while read -r path; do
      case "/$path/" in */../*) die "a picture's path leaves the directory" ;; esac
      if [ ! -f "$dir/all/$path" ]; then
        missing=$((missing + 1))
        continue
      fi
      mkdir -p "$dir/data/$(dirname "$path")"
      mv "$dir/all/$path" "$dir/data/$path"
    done <"$dir/pictures"
    rm -rf "$dir/all"
  fi
  [ "$missing" = 0 ] || die "$missing pictures are missing"
  # Every file must be what the server can read.
  node -e '
    const fs = require("node:fs"), dir = process.argv[1], run = process.argv[2];
    const read = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []).filter((x) => x.endsWith(".json"))
      .map((x) => JSON.parse(fs.readFileSync(d + "/" + x, "utf8")));
    const tournaments = read(dir + "/data"), banks = read(dir + "/data/training");
    if (![...tournaments, ...banks].every((x) => typeof x.keyHash === "string")) throw new Error("a file without its key");
    const pictures = fs.readFileSync(dir + "/pictures", "utf8").split("\n").filter(Boolean).length;
    const at = run.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z");
    const hours = Math.round((Date.now() - Date.parse(at)) / 3600e3);
    const passes = banks.reduce((n, b) => n + (b.logs?.length ?? 0), 0);
    console.log(`OK: ${run}, ${hours} hours old: ${tournaments.length} tournaments, ` +
      `${banks.length} training banks with ${passes} passes, ${pictures} pictures`);
  ' "$dir" "$run"
}

case "${1:-}" in
  nightly) cmd_nightly ;;
  write) cmd_write ;;
  list)
    setup
    runs
    ;;
  check)
    setup
    WORK=$(mktemp -d)
    read_back "$WORK" "${2:-}"
    ;;
  fetch)
    [ -n "${2:-}" ] || die "usage: fetch DIR [RUN]"
    setup
    mkdir -p "$2"
    [ -z "$(ls -A "$2")" ] || die "$2 is not empty"
    read_back "$2" "${3:-}"
    ;;
  *)
    awk 'NR > 2 && /^set -euo/ { exit } NR > 2' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
