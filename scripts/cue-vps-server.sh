#!/usr/bin/env bash
# Runs on a remote Linux host: builds the Cue server at <commit> as <version> and unpacks it where
# Cue's updater looks for runtimes, so "Update everything" can move the remote server onto it.
#
#   ssh <host> 'bash -s' -- <version> <commit> < scripts/cue-vps-server.sh
set -euo pipefail

VERSION="$1"
COMMIT="$2"
REPO_URL="${CUE_REPO_URL:-https://github.com/ImLukeF/cue.git}"
CUE_HOME="${T3CODE_HOME:-$HOME/.cue}"
VPS_DIR="${CUE_VPS_DIR:-$CUE_HOME/server-build}"
BUILD_DIR="${VPS_DIR}/repo"
RUNTIMES="${CUE_RUNTIMES_DIR:-$CUE_HOME/runtime/versions}"
RUNTIME_DIR="$(dirname "$RUNTIMES")"
STATUS_FILE="$RUNTIME_DIR/cue-server-build.json"
LOG_PATH="${CUE_VPS_LOG:-}"
TARGET="$RUNTIMES/$VERSION"

export PATH="$HOME/.local/bin:$HOME/.vite-plus/bin:/usr/local/bin:$PATH"

case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *)
    echo "Unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

mkdir -p "$VPS_DIR" "$RUNTIMES"

if command -v flock >/dev/null 2>&1; then
  exec 9>"$VPS_DIR/build.lock"
  flock 9
fi

if [[ "$(cat "$TARGET/.install-complete" 2>/dev/null || true)" == "$VERSION" ]]; then
  rm -f "$STATUS_FILE"
  echo "Cue server $VERSION is already on this machine."
  exit 0
fi

write_build_status() {
  local status="$1"
  local exit_code="${2:-}"
  local tmp_file="${STATUS_FILE}.$$.tmp"
  node -e '
    const fs = require("fs");
    const [tmpPath, destPath, version, status, pidStr, logPath, exitCodeStr] = process.argv.slice(1);
    const payload = {
      version,
      status,
      pid: Number(pidStr),
      ...(logPath ? { logPath } : {}),
      ...(exitCodeStr !== "" ? { exitCode: Number(exitCodeStr) } : {}),
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload) + "\n");
    fs.renameSync(tmpPath, destPath);
  ' "$tmp_file" "$STATUS_FILE" "$VERSION" "$status" "$$" "$LOG_PATH" "$exit_code" 2>/dev/null || rm -f "$tmp_file"
}

STAGING=""
on_exit() {
  local code=$?
  if [[ -n "$STAGING" && -d "$STAGING" ]]; then
    rm -rf "$STAGING"
  fi
  if [[ "$code" -eq 0 ]]; then
    rm -f "$STATUS_FILE"
  else
    write_build_status "failed" "$code"
  fi
}
trap on_exit EXIT
write_build_status "building"

if [[ ! -d "$BUILD_DIR/.git" ]]; then
  git clone -q "$REPO_URL" "$BUILD_DIR"
fi
cd "$BUILD_DIR"
git fetch -q origin "$COMMIT" || git fetch -q origin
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
MONITOR="$(ls -d "$RUNTIMES"/*/resource-monitor 2>/dev/null | sort -V | tail -n 1 || true)"
if [[ -z "$MONITOR" && -d "$HOME/.t3/runtime/versions" ]]; then
  MONITOR="$(ls -d "$HOME/.t3/runtime/versions"/*/resource-monitor 2>/dev/null | sort -V | tail -n 1 || true)"
fi
if [[ -z "$MONITOR" ]]; then
  echo "Could not find an installed resource-monitor under $RUNTIMES." >&2
  exit 1
fi

rm -rf release-cli
node scripts/build-cli-archive.ts --platform linux --arch "$ARCH" --version "$VERSION" \
  --resource-monitor-dir "$MONITOR" --output-dir release-cli

STAGING="$(mktemp -d "$RUNTIMES/.staging-XXXXXX")"
tar -xzf release-cli/*.tar.gz -C "$STAGING" --strip-components=1
"$STAGING/t3" --version
printf '%s\n' "$VERSION" > "$STAGING/.install-complete"
rm -rf "$TARGET"
mv "$STAGING" "$TARGET"
STAGING=""
git checkout -q -- apps/server/package.json apps/desktop/package.json
echo "Cue server $VERSION is ready in $TARGET."
