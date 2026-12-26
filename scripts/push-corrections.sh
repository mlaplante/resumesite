#!/usr/bin/env bash
# Applies checked corrections to a new blog draft and pushes them to its PR.
#
# Usage: BRANCH=... DRAFT_FILE=... GH_TOKEN=... scripts/push-corrections.sh handover.json
#
# Changes nothing unless the post is new (not on master) and its PR is still
# open. Writes to GITHUB_OUTPUT:
#   draft_sha      the first draft's commit
#   commit_sha     the pushed corrections, if any
#   problem        why corrections weren't pushed, if they weren't
#   checks_failed  true when the PR's checks couldn't be started again
set -euo pipefail
handover=$1
out() { echo "$1=$2" >> "$GITHUB_OUTPUT"; }
stop() { echo "$1"; out problem "$1"; exit 0; }

draft_sha=$(git rev-parse HEAD)
out draft_sha "$draft_sha"

git fetch --quiet --depth=1 origin master
if git cat-file -e "FETCH_HEAD:$DRAFT_FILE" 2>/dev/null; then
  stop "this post is already published"
fi

open=$(gh api "repos/${GITHUB_REPOSITORY}/pulls?state=open&head=${GITHUB_REPOSITORY_OWNER}:${BRANCH}" --jq 'length')
[ "$open" -gt 0 ] || stop "the pull request is no longer open"

node scripts/apply-claims.js "$handover" "$DRAFT_FILE"
# The draft must be the only thing that changed.
changed=$(git status --porcelain)
[ -n "$changed" ] || exit 0
if [ "$changed" != " M $DRAFT_FILE" ]; then
  echo "::error::Unexpected changes: $changed"
  exit 1
fi

git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"
git commit --quiet -m "fix(blog): correct claims in the draft that a source shows are wrong" \
  -m "The pull request's claims comment lists each change with its source." -- "$DRAFT_FILE"

# The lease makes the push fail when the branch moved or was deleted since the
# check, so an edit or a merge made in the meantime always wins.
if ! git push --quiet --force-with-lease="refs/heads/$BRANCH:$draft_sha" origin "HEAD:refs/heads/$BRANCH"; then
  stop "the draft was edited while it was being checked"
fi
out commit_sha "$(git rev-parse HEAD)"

scripts/dispatch-draft-checks.sh "$BRANCH" || out checks_failed true
