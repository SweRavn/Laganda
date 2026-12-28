# SPDX-License-Identifier: AGPL-3.0-only
# shellcheck shell=bash
# Are a commit's checks on GitHub all green? (sourced, bash; needs curl and jq)
# Used by scripts/server-updates.sh and experiments/tournament/server/auto-update.sh.

# The workflows every push to main runs. Without them the answer is no: a
# commit whose checks have not started yet has nothing that is red.
REQUIRED_WORKFLOWS='[".github/workflows/ci.yml", ".github/workflows/commits.yml",
  ".github/workflows/images.yml", ".github/workflows/production.yml",
  ".github/workflows/security.yml"]'

# checks_green OWNER/REPOSITORY COMMIT: one call to GitHub's public API, without
# a login (60 an hour for each address). Anything but a clear yes is a no, also
# a refusal or no answer at all: the caller tries again later.
checks_green() {
  [[ "$1" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$2" =~ ^[0-9a-f]{40}$ ]] || return 1
  curl --proto '=https' --fail --silent --max-time 30 --header 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$1/actions/runs?head_sha=$2&event=push&per_page=100" |
    jq --exit-status --arg commit "$2" --argjson required "$REQUIRED_WORKFLOWS" '
      [.workflow_runs[] | select(.head_branch == "main")] as $runs
      | (.total_count <= 100)
        and all($runs[]; .head_sha == $commit and .status == "completed"
          and (.conclusion | IN("success", "skipped", "neutral")))
        and ($required - [$runs[] | select(.conclusion == "success") | .path] == [])' \
      >/dev/null 2>&1
}
