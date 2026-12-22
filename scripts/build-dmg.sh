#!/bin/sh
set -euo pipefail

sh scripts/build-mac.sh

VERSION=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' macos/Info.plist)
STAGE="dist/dmg-stage"
DMG="dist/TorneosMTG-${VERSION}-intel.dmg"

rm -rf "$STAGE" "$DMG"
mkdir -p "$STAGE"
cp -R "dist/TournamentCalc.app" "$STAGE/Torneos MTG.app"
ln -s /Applications "$STAGE/Applications"

hdiutil create -volname "Torneos MTG" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
rm -rf "$STAGE"
echo "Built DMG: $(pwd)/$DMG"
