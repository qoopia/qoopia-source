#!/bin/sh
# Builds Qoopia for Mac (on a Mac with the Command Line Tools): Qoopia.app with the program inside it, from a package
# folder made by `scripts/build-package.ts --target darwin-arm64` whose `qoopia` is already signed by the same identity.
#   scripts/build-desktop.sh <new out dir> <package dir> [signing identity, default ad-hoc]
# A release sets, in the environment: SPARKLE=<Sparkle 2.10.0 archive> PUBLIC_KEY=<publisher key .pem> (updates),
# NOTARY=<notarytool keychain profile> (notarized app and DMG), SIGNER=<publisher signer> (the feed's EdDSA signature),
# BUILD=<build number, by default the commit time>. Without them: an ad-hoc app for this Mac only.
set -eu
OUT=$1 PKG=$2 ID=${3:--}
HERE=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$PKG/release.json")
BUILD=${BUILD:-$(git -C "$HERE" show -s --format=%ct HEAD 2>/dev/null || date +%s)}
A="$OUT/Qoopia.app" C="$OUT/Qoopia.app/Contents"
[ -e "$OUT" ] && { echo "build-desktop: $OUT must be new" >&2; exit 2; }
# Developer ID: hardened runtime with a timestamp. Ad-hoc: neither (library validation would refuse ad-hoc Sparkle).
HARD=""; [ "$ID" = "-" ] || HARD="--options runtime --timestamp"
sign() { codesign --force $HARD --sign "$ID" "$@"; }

mkdir -p "$C/MacOS" "$C/Resources" "$C/Frameworks"
ditto "$PKG" "$C/Resources/qoopia"
cp "$HERE/src/shell/desktop/Qoopia.icns" "$C/Resources/Qoopia.icns"
FW="" UPDATES=""
if [ -n "${SPARKLE:-}" ]; then
  echo "c2bf58aa8387266ac179357b1415d6f2635f044da8be41042af32425dae6da0c  $SPARKLE" | shasum -a 256 -c - >/dev/null
  tar -xJf "$SPARKLE" -C "$OUT" Sparkle.framework LICENSE
  mv "$OUT/Sparkle.framework" "$C/Frameworks/" && mv "$OUT/LICENSE" "$C/Resources/Sparkle-LICENSE.txt"
  for n in Versions/B/XPCServices/Installer.xpc Versions/B/XPCServices/Downloader.xpc Versions/B/Autoupdate Versions/B/Updater.app ""; do
    sign "$C/Frameworks/Sparkle.framework/$n"
  done
  FW="-F $C/Frameworks -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks"
  KEY=$(sed '/-----/d' "$PUBLIC_KEY" | tr -d '\n' | openssl base64 -d -A | tail -c 32 | openssl base64 -A)
  [ ${#KEY} -eq 44 ] || { echo "build-desktop: cannot read the publisher key $PUBLIC_KEY" >&2; exit 2; }
  # The publisher's Ed25519 key, as Sparkle wants it: the raw 32 bytes in base64 (the key 5.0 shipped with).
  UPDATES="<key>SUFeedURL</key><string>https://qoopia.ai/updates/macos/appcast.xml</string><key>SUPublicEDKey</key><string>$KEY</string>
<key>SUEnableAutomaticChecks</key><true/><key>SUAllowsAutomaticUpdates</key><true/><key>SUAutomaticallyUpdate</key><true/><key>SUVerifyUpdateBeforeExtraction</key><true/>"
fi
# shellcheck disable=SC2086
xcrun swiftc -O -swift-version 5 -target arm64-apple-macos15.0 $FW -o "$C/MacOS/Qoopia" "$HERE/src/shell/desktop/Qoopia.swift"
cat > "$C/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Qoopia</string><key>CFBundleDisplayName</key><string>Qoopia</string>
<key>CFBundleIdentifier</key><string>ai.qoopia.desktop</string><key>CFBundleExecutable</key><string>Qoopia</string>
<key>CFBundleIconFile</key><string>Qoopia</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string><key>CFBundleVersion</key><string>$BUILD</string>
<key>LSMinimumSystemVersion</key><string>15.0</string><key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
$UPDATES
</dict></plist>
PLIST
plutil -lint "$C/Info.plist" >/dev/null
[ "$ID" = "-" ] && codesign --force --sign - "$C/Resources/qoopia/qoopia"
sign "$A"
codesign --verify --deep --strict "$A"
[ -z "${NOTARY:-}" ] && { echo "{\"app\":\"$A\",\"version\":\"$VERSION\",\"build\":$BUILD}"; exit 0; }

# A release: the app notarized and stapled on its own (it keeps its ticket when copied out), then the DMG.
KC="$HOME/Library/Keychains/login.keychain-db"
notarize() { xcrun notarytool submit "$1" --keychain-profile "$NOTARY" --keychain "$KC" --wait --output-format json | tee "$1.notary.json" | grep -q '"status":"Accepted"'; }
ditto -c -k --keepParent "$A" "$OUT/app.zip" && notarize "$OUT/app.zip" && rm "$OUT/app.zip"
xcrun stapler staple "$A" && xcrun stapler validate "$A" && spctl -a -t execute "$A"
STAGE="$OUT/dmg" DMG="$OUT/qoopia-$VERSION-darwin-arm64.dmg"
mkdir "$STAGE" && ditto "$A" "$STAGE/Qoopia.app" && ln -s /Applications "$STAGE/Applications"
cat > "$STAGE/START-HERE.txt" <<TXT
Drag Qoopia to Applications, then open it from there.
The first start sets Qoopia up on this Mac, or moves Qoopia 5.0 with all its memory (the 5.0 file stays untouched beside it).
Qoopia keeps working in the background for your agents; the Q in the menu bar opens the dashboard, connects an iPhone and turns on the public address for ChatGPT and claude.ai.
Updates arrive by themselves; Check for Updates is in the Qoopia menu.
TXT
hdiutil create -srcfolder "$STAGE" -volname Qoopia -format UDZO -ov "$DMG" >/dev/null
rm -rf "$STAGE"
codesign --force --timestamp --sign "$ID" "$DMG" && codesign --verify --strict "$DMG"
notarize "$DMG" && xcrun stapler staple "$DMG" && xcrun stapler validate "$DMG"
spctl -a -t open --context context:primary-signature "$DMG"
SIG=$(sh -c "$SIGNER" < "$DMG" | base64)
printf '{"version":"%s","build":%s,"file":"%s","bytes":%s,"sha256":"%s","ed_signature":"%s"}\n' "$VERSION" "$BUILD" "$(basename "$DMG")" \
  "$(stat -f %z "$DMG")" "$(shasum -a 256 "$DMG" | cut -d' ' -f1)" "$SIG" | tee "$OUT/desktop-release.json"
