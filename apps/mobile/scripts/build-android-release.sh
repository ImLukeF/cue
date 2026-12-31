#!/usr/bin/env bash
# Builds the signed Android release: an AAB for Google Play, which sends each phone only its own part,
# and an arm64 APK for direct download with cue-android.json, which tells installed copies about it.
# Needs JDK 17, ANDROID_HOME, CUE_ANDROID_KEYSTORE (PKCS12, alias "cue") and
# CUE_ANDROID_KEYSTORE_PASSWORD. Every release must use the same key, or phones refuse the update.
set -euo pipefail

: "${ANDROID_HOME:?}" "${CUE_ANDROID_KEYSTORE:?}" "${CUE_ANDROID_KEYSTORE_PASSWORD:?}"
out="${1:?usage: build-android-release.sh <output directory>}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$(dirname "$0")/.."

export APP_VARIANT=production EXPO_NO_GIT_STATUS=1 CI=1
npx expo prebuild --clean --platform android --no-install
gradle() {
  (cd android && ./gradlew --no-daemon --console=plain "$@" \
    -x lintVitalAnalyzeRelease -x lintVitalRelease)
}
gradle :app:bundleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a
gradle :app:assembleRelease -PreactNativeArchitectures=arm64-v8a

version="$(node -p 'JSON.parse(require("child_process").execSync("npx expo config --json",{encoding:"utf8"})).version')"
apk="$out/Cue-$version.apk"
aab="$out/Cue-$version.aab"
tools="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
"$tools/zipalign" -f -P 16 4 android/app/build/outputs/apk/release/app-release.apk "$apk"
"$tools/apksigner" sign --v4-signing-enabled false --ks "$CUE_ANDROID_KEYSTORE" --ks-key-alias cue \
  --ks-pass env:CUE_ANDROID_KEYSTORE_PASSWORD "$apk"
"$tools/apksigner" verify --print-certs "$apk"
"$tools/aapt2" dump badging "$apk" |
  sed -nE "s/^package: name='([^']+)' versionCode='([0-9]+)'.*/{\"applicationId\":\"\1\",\"versionCode\":\2}/p" \
    >"$out/cue-android.json"
grep -q versionCode "$out/cue-android.json"
cp android/app/build/outputs/bundle/release/app-release.aab "$aab"
# Gradle signs with the debug key, and Google Play refuses a bundle with two signers.
zip -qd "$aab" META-INF/MANIFEST.MF 'META-INF/*.SF' 'META-INF/*.RSA'
jarsigner -keystore "$CUE_ANDROID_KEYSTORE" -storepass:env CUE_ANDROID_KEYSTORE_PASSWORD "$aab" cue >/dev/null
jarsigner -verify "$aab" | head -1
