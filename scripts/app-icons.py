#!/usr/bin/env python3
"""Fills every icon and launch-picture slot of the Android and iPhone projects, and the website's icons,
from the two masters in art/: icon.png (the whole square icon) and icon-foreground.png (the frame alone
on a clear ground, for Android's shaped icons). Run it after changing either master. Needs Pillow."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GROUND = (22, 51, 47)   # the gallery wall, the same green as --ground in index.html
icon = Image.open(os.path.join(ROOT, 'art/icon.png')).convert('RGB')
fore = Image.open(os.path.join(ROOT, 'art/icon-foreground.png')).convert('RGBA')
res = os.path.join(ROOT, 'android/app/src/main/res')


def shaped(size, round_):
    """The square icon with its corners rounded off, or cut to a circle."""
    big = icon.resize((size * 4, size * 4), Image.LANCZOS).convert('RGBA')
    mask = Image.new('L', big.size, 0)
    draw = ImageDraw.Draw(mask)
    if round_:
        draw.ellipse((0, 0, big.width - 1, big.height - 1), fill=255)
    else:
        draw.rounded_rectangle((0, 0, big.width - 1, big.height - 1), big.width * 0.18, fill=255)
    big.putalpha(mask)
    return big.resize((size, size), Image.LANCZOS)


def launch(width, height):
    """The wall colour with the frame in the middle, a third of the shorter side across."""
    page = Image.new('RGB', (width, height), GROUND)
    side = round(min(width, height) * 0.6)
    mark = fore.resize((side, side), Image.LANCZOS)
    page.paste(mark, ((width - side) // 2, (height - side) // 2), mark)
    return page


for name, legacy, adaptive in (('mdpi', 48, 108), ('hdpi', 72, 162), ('xhdpi', 96, 216), ('xxhdpi', 144, 324), ('xxxhdpi', 192, 432)):
    folder = os.path.join(res, 'mipmap-' + name)
    shaped(legacy, False).save(os.path.join(folder, 'ic_launcher.png'))
    shaped(legacy, True).save(os.path.join(folder, 'ic_launcher_round.png'))
    fore.resize((adaptive, adaptive), Image.LANCZOS).save(os.path.join(folder, 'ic_launcher_foreground.png'))

for folder in sorted(os.listdir(res)):
    path = os.path.join(res, folder, 'splash.png')
    if os.path.exists(path):
        launch(*Image.open(path).size).save(path)

assets = os.path.join(ROOT, 'ios/App/App/Assets.xcassets')
icon.save(os.path.join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'))
for name in sorted(os.listdir(os.path.join(assets, 'Splash.imageset'))):
    if name.endswith('.png'):
        launch(2732, 2732).save(os.path.join(assets, 'Splash.imageset', name), optimize=True)
# the download page's own copy of the icon
icon.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'server/restoration-app/icon.png'), optimize=True)
# the website's icons, for a browser tab and for a phone's home screen
for name, size in (('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)):
    icon.resize((size, size), Image.LANCZOS).save(os.path.join(ROOT, 'img', name), optimize=True)
print('icons and launch pictures written')
