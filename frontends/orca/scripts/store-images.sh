#!/usr/bin/env bash
# Draws the pictures of the README and of the plugin's page in Orca (images/<name>.webp, 1600x1000)
# and the plugin's icon (images/icon.png, 256x256)
# from the plugin's real pages: one HTML frame per picture (frontends/orca/scripts/store-images/frames.ts)
# holds the headline and shows the pages over the demo review of frontends/orca/scripts/preview.
# Usage: frontends/orca/scripts/store-images.sh [name-filter]   (npm run store-images [name-filter])
# The frames are built in .store-images/, which is removed on exit.
set -euo pipefail

repo=$(cd "$(dirname "$0")/../../.." && pwd)
work="$repo/.store-images"
filter=${1:-}

# shellcheck source=frontends/orca/scripts/chrome.sh
source "$repo/frontends/orca/scripts/chrome.sh"

chrome=$(find_chrome) || {
  echo "store-images: no Chromium found. Set PREVIEW_CHROME to one, or install Playwright's headless shell (npx playwright install chromium-headless-shell) or chromium. A snap Chromium cannot read the hidden $work folder: use another build or set PREVIEW_CHROME." >&2
  exit 1
}
# Playwright opens the browser by its file path, and the node step below runs from the repo root.
exe=$(command -v "$chrome") || {
  echo "store-images: $chrome is not an executable file. Set PREVIEW_CHROME to one." >&2
  exit 1
}
[[ $exe == /* ]] || exe="$PWD/$exe"
command -v convert >/dev/null || {
  echo "store-images: ImageMagick's convert is needed to write the WebP files." >&2
  exit 1
}

rm -rf "$work"
mkdir -p "$work" "$repo/images"
trap 'rm -rf "$work"' EXIT
# From the repo root, so the loader path is relative and safe in a checkout path holding `#`.
cd "$repo"
# In UTC, so the times on the pages are the same on every machine.
TZ=UTC node --experimental-strip-types --no-warnings --import ./frontends/orca/scripts/preview/register.mjs \
  frontends/orca/scripts/store-images/shoot.mjs "$work" "$exe" "$filter"

# The shots are twice the size: scaled down, the text of the pages stays sharp.
for shot in "$work"/*.png; do
  name=$(basename "$shot" .png)
  if [[ $name == icon ]]; then
    convert "$shot" -filter Lanczos -resize 256x256 -strip "$repo/images/icon.png"
    echo "$repo/images/icon.png"
    continue
  fi
  convert "$shot" -filter Lanczos -resize 1600x1000 -define webp:method=6 -quality 85 "$repo/images/$name.webp"
  echo "$repo/images/$name.webp"
done
