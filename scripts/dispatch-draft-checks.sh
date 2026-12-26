#!/usr/bin/env bash
# Starts a draft branch's checks.
#
# Pushes and PRs made with GITHUB_TOKEN start no workflow runs, so on its own a
# draft PR would get no CI at all: no content-schema/dedupe tests, no build, no
# spell check. workflow_dispatch is the one event GITHUB_TOKEN may still
# trigger, and the runs report their checks on the branch's head commit, which
# is the PR's. Every push to the branch needs them again.
#
# Usage: GH_TOKEN=... scripts/dispatch-draft-checks.sh <branch>
set -uo pipefail
branch=$1

# Retry transient API errors, and attempt every dispatch before failing so one
# bad response can't leave the PR without its other checks.
dispatch() {
  local attempt
  for attempt in 1 2 3 4; do
    gh workflow run "$@" && return 0
    echo "::warning::gh workflow run $1 failed (attempt $attempt of 4)"
    [ "$attempt" -lt 4 ] && sleep $((attempt * 15))
  done
  echo "::error::Could not dispatch $1; run it manually on $branch"
  return 1
}

failed=0
for wf in ci.yml typos.yml; do
  dispatch "$wf" --ref "$branch" || failed=1
done
# base=master scopes the secret scan to this PR's commits; without it a
# dispatched gitleaks run scans every branch's full history.
dispatch gitleaks.yml --ref "$branch" -f base=master || failed=1
exit "$failed"
