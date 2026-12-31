#!/usr/bin/env bash
# Builds the Android app into release/restoration-room.apk from the game files in this folder.
# The version it carries is versionName and versionCode in android/app/build.gradle: raise versionCode
# for every build that goes out, or phones will not take it as an update.
# Needs a JDK 21 and the Android SDK. Their places on this machine are the defaults below; set
# JAVA_HOME, ANDROID_HOME or GRADLE_USER_HOME before running to use others.
set -euo pipefail
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-$(ls -d "$HOME"/.cache/android-build/jdk-21* | head -1)}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$HOME/.cache/android-build/gradle}"
bash scripts/www.sh
npx cap sync android > /dev/null
(cd android && ./gradlew assembleDebug -q)
mkdir -p release
cp android/app/build/outputs/apk/debug/app-debug.apk release/restoration-room.apk
ver=$(sed -n 's/.*versionName "\(.*\)".*/\1/p' android/app/build.gradle)
build=$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' android/app/build.gradle)
echo "Android $ver (build $build) is in release/restoration-room.apk"
