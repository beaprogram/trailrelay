#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project="$PWD"
: "${ANDROID_HOME:?Install the Android SDK and set ANDROID_HOME}"
test -d node_modules || { echo "Run npm ci first." >&2; exit 1; }
mkdir -p build
native="$(mktemp -d "$project/build/android-build.XXXXXXXX")"
trap 'rm -rf "$native"' EXIT
rsync -a --exclude .git --exclude ".env*" --exclude .expo --exclude .native-test --exclude android --exclude build \
  --exclude node_modules --exclude dist --exclude test-results "$project/" "$native/"
ln -s "$project/node_modules" "$native/node_modules"
export TRAILRELAY_LOCAL_ANDROID=1 EXPO_PUBLIC_API_URL=http://127.0.0.1:8056
cd "$native"
npx expo prebuild --platform android --no-install
cd android
./gradlew --no-daemon --max-workers=2 -PreactNativeArchitectures=arm64-v8a \
  -Pandroid.enableMinifyInReleaseBuilds=false -Pandroid.enableShrinkResourcesInReleaseBuilds=false :app:assembleRelease
cp app/build/outputs/apk/release/app-release.apk "$project/build/trailrelay-android.apk"
printf 'Built %s\n' "$project/build/trailrelay-android.apk"
