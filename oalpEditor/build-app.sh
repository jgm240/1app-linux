#!/bin/bash
# Builds out/oalpEditor.app for Apple silicon and Intel Macs. Needs Xcode or its command line tools.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT
new=$work/oalpEditor.app/Contents
mkdir -p "$new/MacOS" "$new/Resources/editor"
for arch in arm64 x86_64; do
    xcrun swiftc -O -target "$arch-apple-macos12.0" main.swift updater.swift -o "$work/$arch" &
done
wait
lipo -create "$work/arm64" "$work/x86_64" -output "$new/MacOS/oalpEditor"
install -m 755 update-stick.sh "$new/Resources/"
cp index.html style.css oalp.js stick.js editor.js "$new/Resources/editor/"
xcrun swift icon.swift "$work/icon.iconset"
iconutil -c icns "$work/icon.iconset" -o "$new/Resources/icon.icns"
cat > "$new/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>oalpEditor</string>
  <key>CFBundleIdentifier</key><string>org.oneapplinux.oalpeditor</string>
  <key>CFBundleExecutable</key><string>oalpEditor</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$(cat ../VERSION)</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>CFBundleDocumentTypes</key><array><dict>
    <key>CFBundleTypeName</key><string>OALP program</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>LSHandlerRank</key><string>Owner</string>
    <key>LSItemContentTypes</key><array><string>org.oneapplinux.oalp</string></array>
    <key>NSDocumentClass</key><string>OalpDocument</string>
  </dict></array>
  <key>UTExportedTypeDeclarations</key><array><dict>
    <key>UTTypeIdentifier</key><string>org.oneapplinux.oalp</string>
    <key>UTTypeDescription</key><string>OALP program</string>
    <key>UTTypeConformsTo</key><array><string>public.plain-text</string></array>
    <key>UTTypeTagSpecification</key><dict><key>public.filename-extension</key><array><string>oalp</string></array></dict>
  </dict></array>
</dict></plist>
P
codesign --force --sign - "$work/oalpEditor.app"
mkdir -p ../out
rm -rf ../out/oalpEditor.app
mv "$work/oalpEditor.app" ../out/
echo "Built out/oalpEditor.app"
