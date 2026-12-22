#!/bin/sh
set -euo pipefail

APP="dist/TournamentCalc.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web"

swiftc -O macos/main.swift -o "$APP/Contents/MacOS/TournamentCalc" -framework Cocoa -framework WebKit

cp -R public/. "$APP/Contents/Resources/web/"
find "$APP/Contents/Resources/web" -name ".DS_Store" -delete
cp macos/Info.plist "$APP/Contents/Info.plist"
if [ -f macos/AppIcon.icns ]; then
  cp macos/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
fi

codesign --force --deep -s - "$APP"
echo "Built: $(pwd)/$APP"
