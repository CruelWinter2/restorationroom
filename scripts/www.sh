#!/usr/bin/env bash
# Gathers the game's files into www/, the folder the phone apps are packed from.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p www
find www -mindepth 1 -delete
cp -R index.html manifest.webmanifest data.js game.js mix.js music.js paint.js fonts img music www/
echo "www/ holds $(find www -type f | wc -l) files"
