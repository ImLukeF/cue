#!/usr/bin/env sh
set -eu

REPO="${CUE_REPO:-ImLukeF/cue}"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"

log() {
  printf "==> %s\n" "$1"
}

fail() {
  printf "Error: %s\n" "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "Missing required command: $1"
}

need_cmd curl
need_cmd uname

OS="$(uname -s)"
ARCH="$(uname -m)"

log "Checking latest Cue release from ${REPO}..."
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")"
TAG="$(printf "%s" "$RELEASE_JSON" | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
[ -n "$TAG" ] || fail "Could not determine latest release tag from ${API_URL}"
VERSION="${TAG#core-v}"
VERSION="${VERSION#v}"

TMP_DIR="$(mktemp -d)"
cleanup() {
  if [ -n "${MOUNT_DIR:-}" ] && [ -d "${MOUNT_DIR:-}" ]; then
    hdiutil detach "$MOUNT_DIR" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

case "$OS" in
  Darwin)
    case "$ARCH" in
      arm64) ;;
      *) fail "Prebuilt Cue macOS binaries currently require Apple Silicon (arm64); found ${ARCH}." ;;
    esac
    DMG_NAME="Cue-${VERSION}-arm64.dmg"
    DMG_URL="https://github.com/${REPO}/releases/download/${TAG}/${DMG_NAME}"
    DMG_PATH="${TMP_DIR}/${DMG_NAME}"
    log "Downloading ${DMG_NAME}..."
    curl -fL --progress-bar "$DMG_URL" -o "$DMG_PATH"

    MOUNT_DIR="${TMP_DIR}/mount"
    mkdir -p "$MOUNT_DIR"
    log "Mounting ${DMG_NAME}..."
    hdiutil attach -readonly -nobrowse -mountpoint "$MOUNT_DIR" "$DMG_PATH" >/dev/null
    [ -d "${MOUNT_DIR}/Cue.app" ] || fail "Cue.app not found inside ${DMG_NAME}"

    INSTALL_DIR="/Applications"
    if [ ! -w "$INSTALL_DIR" ]; then
      INSTALL_DIR="${HOME}/Applications"
      mkdir -p "$INSTALL_DIR"
    fi
    log "Installing Cue.app to ${INSTALL_DIR}/Cue.app..."
    rm -rf "${INSTALL_DIR}/Cue.app"
    ditto "${MOUNT_DIR}/Cue.app" "${INSTALL_DIR}/Cue.app"
    log "Installed Cue ${VERSION} to ${INSTALL_DIR}/Cue.app."
    ;;
  Linux)
    case "$ARCH" in
      x86_64|amd64) LINUX_ARCH="x64" ;;
      aarch64|arm64) LINUX_ARCH="arm64" ;;
      *) fail "Unsupported Linux architecture: ${ARCH}" ;;
    esac
    TAR_NAME="t3-${VERSION}-linux-${LINUX_ARCH}.tar.gz"
    TAR_URL="https://github.com/${REPO}/releases/download/${TAG}/${TAR_NAME}"
    TAR_PATH="${TMP_DIR}/${TAR_NAME}"
    log "Downloading ${TAR_NAME}..."
    curl -fL --progress-bar "$TAR_URL" -o "$TAR_PATH"

    INSTALL_ROOT="${HOME}/.local/share/cue"
    BIN_DIR="${HOME}/.local/bin"
    mkdir -p "$INSTALL_ROOT" "$BIN_DIR"
    rm -rf "${INSTALL_ROOT}/current"
    mkdir -p "${INSTALL_ROOT}/current"
    tar -xzf "$TAR_PATH" -C "${INSTALL_ROOT}/current"
    if [ -x "${INSTALL_ROOT}/current/bin/cue" ]; then
      ln -sf "${INSTALL_ROOT}/current/bin/cue" "${BIN_DIR}/cue"
    elif [ -x "${INSTALL_ROOT}/current/bin/t3" ]; then
      ln -sf "${INSTALL_ROOT}/current/bin/t3" "${BIN_DIR}/cue"
    fi
    log "Installed Cue ${VERSION} server to ${INSTALL_ROOT}/current."
    log "Ensure ${BIN_DIR} is on your PATH, then run: cue"
    ;;
  *)
    fail "Unsupported OS: ${OS}. Download the Windows installer from https://github.com/${REPO}/releases/latest"
    ;;
esac
