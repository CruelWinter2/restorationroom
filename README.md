# Restoration Room

A colour mixing game for phones. A painting appears, one of its colours is circled, and you mix your own paint to match it.

Open `index.html` to play. The game is plain HTML, CSS and JavaScript with no build step.

It is played at https://cruelwinter.org/restoration/ . `bash scripts/deploy.sh` publishes the files in this folder there.

On a phone the page can be added to the home screen, where it opens full screen like an app. An iPhone reads how to show it only when the icon is added, so after a change to those tags in `index.html` or to `manifest.webmanifest` the icon has to be removed and added again.

## Phone apps

The same files are packed into an Android app and an iPhone app with Capacitor. Nothing in the game depends on it: the apps show `index.html` full screen, with the fonts, pictures and music inside, so they play with no connection.

- `npm ci` once, to fetch the packaging tools.
- The version of both apps is `versionName` and `versionCode` in `android/app/build.gradle`. Raise `versionCode` for every build that goes out.
- `bash scripts/build-android.sh` builds `release/restoration-room.apk` (needs a JDK 21 and the Android SDK).
- Pushing a version change starts the "iOS build" workflow on GitHub, which builds the unsigned iPhone app on a Mac runner. `bash scripts/fetch-ipa.sh` waits for it and saves `release/Restoration-Room.ipa`.
- `bash scripts/deploy-app.sh` publishes the download page, the APK and the iPhone build to https://cruelwinter.org/restoration-app/ .
- The app icon and the website's icons come from `art/icon.png` and `art/icon-foreground.png`. After changing either, run `python3 scripts/app-icons.py` (needs Pillow).

The apps hold their own copy of the game, so a change to the game reaches them only through a new build. Progress is kept on the device, separately in the browser and in each app.

## Credits

- **Paintings.** Public-domain works photographed by The Metropolitan Museum of Art, New York, and shared through its Open Access programme. This game is not affiliated with the museum.
- **Typefaces.** Inter and Playfair Display, under the SIL Open Font License (the licence texts are in `fonts/`).
- **Music.** Chopin nocturnes Op. 9 No. 2, Op. 55 No. 2 and Op. 72 No. 1, from Musopen's public-domain recordings (CC0 1.0).
- "Gymnopedie No 1" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: By Attribution 4.0. https://creativecommons.org/licenses/by/4.0/ (converted to 128 kbps MP3).
