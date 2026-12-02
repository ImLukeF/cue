#!/usr/bin/env bash
# Runs on a remote Linux host: builds the Cue server at <commit> as <version> and unpacks it where
# Cue's updater looks for runtimes, so "Update everything" can move the remote server onto it.
#
#   ssh <host> 'bash -s' -- <version> <commit> < scripts/cue-vps-server.sh
set -euo pipefail

VERSION="$1"
COMMIT="$2"
REPO_URL="${CUE_REPO_URL:-https://github.com/ImLukeF/cue.git}"
VPS_DIR="${CUE_VPS_DIR:-$HOME/.cue/server-build}"
BUILD_DIR="${VPS_DIR}/repo"
RUNTIMES="${CUE_RUNTIMES_DIR:-$HOME/.t3/runtime/versions}"
TARGET="$RUNTIMES/$VERSION"

if [[ "$(cat "$TARGET/.install-complete" 2>/dev/null)" == "$VERSION" ]]; then
  echo "Cue server $VERSION is already on this machine."
  exit 0
fi

if [[ ! -d "$BUILD_DIR/.git" ]]; then
  git clone -q "$REPO_URL" "$BUILD_DIR"
fi
cd "$BUILD_DIR"
git fetch -q origin "$COMMIT"
git checkout -q --force --detach "$COMMIT"
git clean -qfdx -e node_modules -e '**/node_modules'

pnpm install --frozen-lockfile --prefer-offline >/dev/null
export PATH="$PWD/node_modules/.bin:$PATH" APP_VERSION="$VERSION"
node -e '
  const fs = require("fs");
  for (const p of ["apps/server/package.json", "apps/desktop/package.json"]) {
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    j.version = process.argv[1];
    fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  }
' "$VERSION"

vp run --filter t3 build
node apps/server/scripts/cli.ts build-exe

# The resource monitor is a Rust binary that rarely changes; reuse the newest installed one.
MONITOR="$(ls -d "$RUNTIMES"/*/resource-monitor 2>/dev/null | sort -V | tail -n 1)"
rm -rf release-cli
node scripts/build-cli-archive.ts --platform linux --arch x64 --version "$VERSION" \
  --resource-monitor-dir "$MONITOR" --output-dir release-cli

STAGING="$(mktemp -d "$RUNTIMES/.staging-XXXXXX")"
tar -xzf release-cli/*.tar.gz -C "$STAGING" --strip-components=1
"$STAGING/t3" --version
printf '%s\n' "$VERSION" > "$STAGING/.install-complete"
rm -rf "$TARGET"
mv "$STAGING" "$TARGET"
git checkout -q -- apps/server/package.json apps/desktop/package.json
echo "Cue server $VERSION is ready in $TARGET."
