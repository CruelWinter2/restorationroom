#!/usr/bin/env bash
# Publishes the app download page to https://cruelwinter.org/restoration-app/ with the APK in
# release/ and the page's pictures. The version shown comes from android/app/build.gradle and the
# size from the APK itself, so both follow every build. The iPhone build in release/, if there is
# one, goes alongside it at restoration-app/Restoration-Room.ipa (not linked from the page).
# The page borrows its typefaces from the game's own folder on the site (/restoration/fonts/).
set -euo pipefail
cd "$(dirname "$0")/.."
apk=release/restoration-room.apk
[ -f "$apk" ] || { echo "No $apk. Run scripts/build-android.sh first." >&2; exit 1; }
ver=$(sed -n 's/.*versionName "\(.*\)".*/\1/p' android/app/build.gradle)
# the build number goes into the download link, so a new build under the same version name is
# never answered with a stored copy of the one before
build=$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' android/app/build.gradle)
# the size shown is read from the APK being published, in the megabytes a phone shows for a
# download (1 MB = 1,000,000 bytes)
bytes=$(stat -c %s "$apk")
size=$(awk -v b="$bytes" 'BEGIN { printf "%.1f", b / 1000000 }')
dir=/var/www/html/restoration-app
docker exec -u www-data cruelwinter_site mkdir -p "$dir"
docker exec -i -u www-data cruelwinter_site sh -c "cat > $dir/restoration-room.apk.new && mv $dir/restoration-room.apk.new $dir/restoration-room.apk" < "$apk"
for f in server/restoration-app/*.webp server/restoration-app/*.png; do
  docker exec -i -u www-data cruelwinter_site sh -c "cat > $dir/$(basename "$f")" < "$f"
done
sed -e "s/__VERSION__/$ver/g" -e "s/__BUILD__/$build/g" -e "s/__SIZE__/$size/g" server/restoration-app/index.html \
  | docker exec -i -u www-data cruelwinter_site sh -c "cat > $dir/index.html"
# the file on the site must be the one the page describes
live=$(docker exec cruelwinter_site stat -c %s "$dir/restoration-room.apk")
[ "$live" = "$bytes" ] || { echo "The published APK is $live bytes, not $bytes. The page's size would be wrong." >&2; exit 1; }
echo "Android $ver ($size MB) published to https://cruelwinter.org/restoration-app/"
ipa=release/Restoration-Room.ipa
if [ -f "$ipa" ]; then
  docker exec -i -u www-data cruelwinter_site sh -c "cat > $dir/Restoration-Room.ipa.new && mv $dir/Restoration-Room.ipa.new $dir/Restoration-Room.ipa" < "$ipa"
  echo "iPhone build at https://cruelwinter.org/restoration-app/Restoration-Room.ipa"
fi
