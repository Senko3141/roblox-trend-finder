#!/usr/bin/env bash
# Keeps collected data on a separate `data` branch so `main` stays code-only.
#
#   scripts/data-branch.sh pull   clone the data branch into ./data (or start empty)
#   scripts/data-branch.sh push   replace the data branch with ./data as ONE fresh commit
#
# Each push is a single orphan commit (force-pushed), so the branch never accumulates history
# and the repo stays small: old snapshots are pruned by the analyzer, and their blobs are
# garbage-collected by GitHub instead of living forever in history. The data directory itself
# holds everything the analyzer needs (daily rollups keep hourly averages).
set -euo pipefail

if [[ -n "${DATA_REMOTE:-}" ]]; then
  REMOTE="$DATA_REMOTE" # for local testing against another remote
else
  : "${GITHUB_TOKEN:?GITHUB_TOKEN is required}"
  : "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
  REMOTE="https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
fi
DIR="${DATA_DIR:-data}"

case "${1:-}" in
  pull)
    rm -rf "$DIR"
    if git ls-remote --exit-code --heads "$REMOTE" data >/dev/null 2>&1; then
      git clone --quiet --depth 1 --branch data --single-branch "$REMOTE" "$DIR"
      echo "Checked out the data branch into $DIR"
    else
      mkdir -p "$DIR"
      git -C "$DIR" init --quiet -b data
      git -C "$DIR" remote add origin "$REMOTE"
      echo "No data branch yet: starting with an empty $DIR"
    fi
    ;;
  push)
    cd "$DIR"
    git config user.name "trend-finder-bot"
    git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
    git checkout --quiet --orphan "snapshot-$$"
    git add -A
    git commit --quiet -m "Data snapshot $(date -u +%Y-%m-%dT%H:%MZ)"
    git push --quiet --force origin "HEAD:refs/heads/data"
    echo "Pushed data branch ($(du -sh --exclude=.git . | cut -f1))"
    ;;
  *)
    echo "usage: $0 pull|push" >&2
    exit 2
    ;;
esac
