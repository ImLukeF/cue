#!/usr/bin/env bash
# Builds the signed Android release: an APK for direct download and an AAB for Google Play.
# Needs JDK 17, ANDROID_HOME, CUE_ANDROID_KEYSTORE (PKCS12, alias "cue") and
# CUE_ANDROID_KEYSTORE_PASSWORD. Every release must use the same key, or phones refuse the update.
set -euo pipefail

: "${ANDROID_HOME:?}" "${CUE_ANDROID_KEYSTORE:?}" "${CUE_ANDROID_KEYSTORE_PASSWORD:?}"
out="${1:?usage: build-android-release.sh <output directory>}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$(dirname "$0")/.."

export APP_VARIANT=production EXPO_NO_GIT_STATUS=1 CI=1
# Gradle reads these as project properties, which keeps the password out of the process list.
export ORG_GRADLE_PROJECT_reactNativeArchitectures="${CUE_ANDROID_ABIS:-armeabi-v7a,arm64-v8a}"

npx expo prebuild --clean --platform android --no-install
(cd android && ./gradlew --no-daemon --console=plain :app:assembleRelease :app:bundleRelease \
  -x lintVitalAnalyzeRelease -x lintVitalRelease)

version="$(node -p 'JSON.parse(require("child_process").execSync("npx expo config --json",{encoding:"utf8"})).version')"
apk="$out/Cue-$version.apk"
aab="$out/Cue-$version.aab"
tools="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
"$tools/zipalign" -f -P 16 4 android/app/build/outputs/apk/release/app-release.apk "$apk"
"$tools/apksigner" sign --ks "$CUE_ANDROID_KEYSTORE" --ks-key-alias cue \
  --ks-pass env:CUE_ANDROID_KEYSTORE_PASSWORD "$apk"
"$tools/apksigner" verify --print-certs "$apk"
cp android/app/build/outputs/bundle/release/app-release.aab "$aab"
jarsigner -keystore "$CUE_ANDROID_KEYSTORE" -storepass:env CUE_ANDROID_KEYSTORE_PASSWORD "$aab" cue >/dev/null
jarsigner -verify "$aab" | head -1
