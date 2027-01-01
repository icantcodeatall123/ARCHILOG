#!/bin/bash
# make-dmg.sh <app> <image>: a disk image with the app beside Applications, to drag it there.
#
# Tauri can make one, but it arranges the window by scripting Finder and leaves that out on a
# build machine. Here the arrangement is a file, `dmg-layout`, which Finder reads as `.DS_Store`.
# It was written with the Python package ds_store: a window of 560 by 360, icons of 128, the app
# at 150,150 and Applications at 410,150. It names the app, so a new name needs a new file.
set -euo pipefail
app=$1 image=$2
here=$(cd "$(dirname "$0")" && pwd)
folder=$(mktemp -d)
ditto "$app" "$folder/$(basename "$app")"
ln -s /Applications "$folder/Applications"
cp "$here/dmg-layout" "$folder/.DS_Store"

# macOS scans the new app while the image is made, and hdiutil then stops with "Resource busy".
for try in 1 2 3 4 5; do
  if hdiutil create -volname "$(basename "$app" .app)" -srcfolder "$folder" -fs HFS+ -format UDZO -ov "$image"; then
    exit 0
  fi
  echo "try $try failed"
  sleep 10
done
exit 1
