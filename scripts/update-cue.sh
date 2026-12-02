#!/usr/bin/env bash
set -euo pipefail

# Sync Cue with the latest upstream T3 Code stable release, rebuild /Applications/Cue.app,
# and optionally publish a GitHub Release to ImLukeF/cue for Cue's built-in auto-updater.
#
# Usage:
#   ./scripts/update-cue.sh                           # sync latest T3 stable + rebuild /Applications/Cue.app
#   ./scripts/update-cue.sh --no-sync                 # rebuild /Applications/Cue.app as <base>-beta.<N>
#   ./scripts/update-cue.sh --no-sync --release       # build DMG/ZIP + latest-mac.yml and publish stable GitHub Release
#   ./scripts/update-cue.sh --no-sync --release --version 0.2.0  # publish explicit SemVer release

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"
export PATH="$REPO_DIR/node_modules/.bin:/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"

DO_SYNC=1
DO_RELEASE=0
EXPLICIT_VERSION=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-sync) DO_SYNC=0; shift ;;
    --release) DO_RELEASE=1; shift ;;
    --version)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "--version requires a SemVer argument (e.g. 0.1.14 or 0.1.14-beta.1)." >&2
        exit 1
      fi
      EXPLICIT_VERSION="${2#v}"
      shift 2
      ;;
    --version=*)
      EXPLICIT_VERSION="${1#--version=}"
      EXPLICIT_VERSION="${EXPLICIT_VERSION#v}"
      shift
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ "$DO_SYNC" -eq 1 ]]; then
  echo "==> Fetching upstream T3 Code tags..."
  git fetch upstream --tags
  LATEST_TAG="$(git tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1)"
  if [[ -z "$LATEST_TAG" ]]; then
    echo "Could not find a stable upstream tag." >&2
    exit 1
  fi
  echo "==> Latest T3 Code stable tag: $LATEST_TAG"
  if git merge-base --is-ancestor "$LATEST_TAG" HEAD; then
    echo "==> Cue is already up to date with $LATEST_TAG."
  else
    echo "==> Merging $LATEST_TAG into $(git branch --show-current)..."
    git merge "$LATEST_TAG" -m "chore(sync): merge upstream t3code $LATEST_TAG into Cue"
  fi
fi

BASE_VERSION="$(node -p 'require("./apps/desktop/package.json").version')"
BASE_CORE="${BASE_VERSION%%-*}"
UPDATE_REPO="${CUE_UPDATE_REPO:-ImLukeF/cue}"

if [[ "$DO_RELEASE" -eq 1 ]]; then
  # Public GitHub Releases must use clean SemVer so electron-updater's stable channel sees them.
  VERSION="${EXPLICIT_VERSION:-$BASE_VERSION}"
  if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "Release version must be valid SemVer (e.g. 0.1.14 or 0.1.14-beta.1), got: $VERSION" >&2
    exit 1
  fi
  if [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    RELEASE_TAG="core-v$VERSION"
    RELEASE_FLAGS=()
  else
    RELEASE_TAG="v$VERSION"
    RELEASE_FLAGS=(--prerelease)
  fi
  echo "==> Building Cue release v$VERSION (tag: $RELEASE_TAG)..."
  rm -rf release
  T3CODE_DESKTOP_UPDATE_REPOSITORY="$UPDATE_REPO" \
    node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 --output-dir release --build-version "$VERSION" --verbose
  if [[ -d release/mac-arm64/Cue.app ]]; then
    rm -rf /Applications/Cue.app
    ditto release/mac-arm64/Cue.app /Applications/Cue.app
    xattr -cr /Applications/Cue.app
    rm -rf release/mac-arm64/Cue.app
  fi
  if [[ ! -f release/latest-mac.yml ]]; then
    echo "Expected release/latest-mac.yml for auto-updater metadata, but it was not generated." >&2
    exit 1
  fi
  echo "==> Publishing GitHub Release $RELEASE_TAG to $UPDATE_REPO..."
  ASSETS=()
  for f in release/*.dmg release/*.zip release/latest-mac.yml release/*.blockmap; do
    [[ -f "$f" ]] && ASSETS+=("$f")
  done
  gh release create "$RELEASE_TAG" "${ASSETS[@]}" \
    --repo "$UPDATE_REPO" \
    --title "Cue v$VERSION" \
    --notes "Cue v$VERSION." \
    "${RELEASE_FLAGS[@]}"
else
  # Beta builds count first-parent commits since the last Cue release tag (or fork base),
  # staying monotonic across upstream merges and graduating cleanly to <base> on --release.
  BASE_TAG="$(git tag -l 'core-v*' --merged HEAD --sort=-v:refname | head -n 1 || true)"
  if [[ -z "$BASE_TAG" ]] && git rev-parse -q --verify refs/tags/v0.1.13 >/dev/null 2>&1; then
    BASE_TAG="v0.1.13"
  fi
  if [[ -n "$BASE_TAG" ]]; then
    BETA_NUM="$(git rev-list --first-parent --count "${BASE_TAG}..HEAD")"
  else
    BETA_NUM="$(git rev-list --first-parent --count HEAD)"
  fi
  [[ "$BETA_NUM" -lt 1 ]] && BETA_NUM=1
  VERSION="${EXPLICIT_VERSION:-${BASE_CORE}-beta.${BETA_NUM}}"
  echo "==> Building Cue v$VERSION..."
  T3CODE_DESKTOP_UPDATE_REPOSITORY="$UPDATE_REPO" \
    node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64 --output-dir release --build-version "$VERSION" --verbose
  rm -rf /Applications/Cue.app
  ditto release/mac-arm64/Cue.app /Applications/Cue.app
  xattr -cr /Applications/Cue.app
  rm -rf release/mac-arm64/Cue.app
fi

echo "==> Verifying signature..."
codesign -dv -r- /Applications/Cue.app 2>&1 | grep -E "Identifier=|Authority=|TeamIdentifier=|designated =>" || true

# Push the matching beta tag so GitHub Actions builds and publishes Linux server
# archives (SHA256SUMS + t3-<version>-linux-{x64,arm64}.tar.gz) for remote servers.
if [[ "$DO_RELEASE" -eq 0 && "${CUE_SKIP_RELEASE_TAG:-0}" != "1" && "$VERSION" == *-beta.* ]]; then
  COMMIT="$(git rev-parse HEAD)"
  SERVER_TAG="v$VERSION"
  if git branch -r --contains "$COMMIT" 2>/dev/null | grep -q 'origin/'; then
    if git ls-remote --exit-code --tags origin "refs/tags/$SERVER_TAG" >/dev/null 2>&1; then
      echo "==> Server release tag $SERVER_TAG already exists on origin."
    elif git tag -f "$SERVER_TAG" "$COMMIT" && git push origin "refs/tags/$SERVER_TAG" >/dev/null 2>&1; then
      echo "==> Pushed $SERVER_TAG — GitHub Actions is building Linux server archives."
    else
      echo "==> Skipped pushing server release tag $SERVER_TAG (offline or push rejected)."
    fi
  else
    echo "==> Skipped server release tag $SERVER_TAG: commit $COMMIT is not pushed to origin."
  fi
fi

# Optional remote Linux server rebuilds: configure SSH host aliases via CUE_VPS_HOSTS
# (space- or comma-separated), CUE_VPS_HOST, or one host per line in ~/.cue/vps-hosts.
VPS_HOSTS=()
if [[ -n "${CUE_VPS_HOSTS:-}" ]]; then
  IFS=', ' read -r -a VPS_HOSTS <<< "$CUE_VPS_HOSTS"
elif [[ -n "${CUE_VPS_HOST:-}" ]]; then
  VPS_HOSTS=("$CUE_VPS_HOST")
else
  VPS_HOSTS_FILE="${CUE_HOME:-$HOME/.cue}/vps-hosts"
  if [[ -f "$VPS_HOSTS_FILE" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      line="${line%%#*}"
      line="${line#"${line%%[![:space:]]*}"}"
      line="${line%"${line##*[![:space:]]}"}"
      [[ -n "$line" ]] && VPS_HOSTS+=("$line")
    done < "$VPS_HOSTS_FILE"
  fi
fi

if [[ "${#VPS_HOSTS[@]}" -gt 0 ]]; then
  COMMIT="$(git rev-parse HEAD)"
  if ! git branch -r --contains "$COMMIT" 2>/dev/null | grep -q 'origin/'; then
    echo "==> Skipped remote server builds: commit $COMMIT is not pushed to origin."
  else
    REMOTE_VPS_DIR="${CUE_VPS_DIR:-}"
    QUOTED_DIR="$(printf '%q' "$REMOTE_VPS_DIR")"
    QUOTED_VERSION="$(printf '%q' "$VERSION")"
    QUOTED_COMMIT="$(printf '%q' "$COMMIT")"
    for HOST in "${VPS_HOSTS[@]}"; do
      [[ -z "$HOST" ]] && continue
      if ssh -o ConnectTimeout=10 -o BatchMode=yes "$HOST" \
        "bash -c 'set -euo pipefail; VPS_DIR=\"\${1:-\$HOME/.cue/server-build}\"; LOG_PATH=\"\$VPS_DIR/logs/cue-vps-server.log\"; mkdir -p \"\$VPS_DIR/logs\"; cat > \"\$VPS_DIR/cue-vps-server.sh\"; chmod +x \"\$VPS_DIR/cue-vps-server.sh\"; nohup env CUE_VPS_DIR=\"\$VPS_DIR\" CUE_VPS_LOG=\"\$LOG_PATH\" bash \"\$VPS_DIR/cue-vps-server.sh\" \"\$2\" \"\$3\" > \"\$LOG_PATH\" 2>&1 < /dev/null &' _ $QUOTED_DIR $QUOTED_VERSION $QUOTED_COMMIT" \
        < scripts/cue-vps-server.sh; then
        echo "==> Building the matching remote server on ${HOST} (log: ${HOST}:${REMOTE_VPS_DIR:-~/.cue/server-build}/logs/cue-vps-server.log)."
      else
        echo "==> Skipped remote server build on ${HOST}: SSH failed or host unreachable."
      fi
    done
  fi
fi

echo "==> Done! Installed /Applications/Cue.app (v$VERSION). Quit and reopen Cue to pick it up."
