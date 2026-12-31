#!/usr/bin/env bash
# Publishes the game to https://cruelwinter.org/restoration/ (the cruelwinter_site container serves
# /var/www/html; real folders there bypass the site's page routing). Files are written by the
# container's web user so ownership stays right.
set -euo pipefail
cd "$(dirname "$0")/.."
dest=/var/www/html/restoration
for f in game.js mix.js music.js paint.js data.js; do node --check "$f"; done
docker exec -u www-data cruelwinter_site mkdir -p "$dest"
# replace the published copy: clear the folder's contents, then unpack this one
docker exec -u www-data cruelwinter_site find "$dest" -mindepth 1 -delete
tar -cf - index.html manifest.webmanifest data.js game.js mix.js music.js paint.js fonts img music | docker exec -i -u www-data cruelwinter_site tar -C "$dest" --no-same-owner -xf -
docker exec -i -u www-data cruelwinter_site sh -c "cat > $dest/.htaccess" < server/restoration.htaccess
docker exec -i -u www-data cruelwinter_site sh -c "cat > $dest/index.php" < server/index.php
# The content network keeps scripts for hours, so the published page asks for them by this commit's
# name and a new version is fetched at once.
v=$(git rev-parse --short HEAD)
sed -E "s/(<script src=\"[a-z]+\.js)\"/\1?v=$v\"/" index.html | docker exec -i -u www-data cruelwinter_site sh -c "cat > $dest/index.html"
echo "Published to https://cruelwinter.org/restoration/"
