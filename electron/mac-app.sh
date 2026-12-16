#!/bin/sh
# Makes ~/Applications/Duskboard.app, which opens Duskboard from this checkout with its own name and icon, and keeps it
# in the Dock: the Mac counterpart of shortcuts.ps1. Run it again if the folder moves or after Electron is updated.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
electron="$repo/node_modules/electron/dist/Electron.app"
app="$HOME/Applications/Duskboard.app"

[ -d "$repo/node_modules/electron" ] || { echo 'Run npm ci first.' >&2; exit 1; }
# npm ci leaves Electron's own download for its first run.
[ -d "$electron" ] || node "$repo/node_modules/electron/install.js"
if pgrep -f "$app/Contents/MacOS/" >/dev/null; then echo 'Quit Duskboard first.' >&2; exit 1; fi

# A copy of Electron under Duskboard's name. On APFS it is a clone, so it takes no extra space.
mkdir -p "$HOME/Applications"
rm -rf "$app"
cp -cR "$electron" "$app" 2>/dev/null || { rm -rf "$app"; cp -R "$electron" "$app"; }
plist="$app/Contents/Info.plist"
set_key() { /usr/libexec/PlistBuddy -c "Set :$1 $2" "$plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :$1 string $2" "$plist"; }
set_key CFBundleName Duskboard
set_key CFBundleDisplayName Duskboard
set_key CFBundleIdentifier io.github.pytechno.duskboard
set_key CFBundleIconFile duskboard.icns
cp "$here/icon.icns" "$app/Contents/Resources/duskboard.icns"

# Electron runs Resources/app. It only loads main.js from this checkout, so a git pull here reaches the app; its
# productName keeps the settings in the same folder as npm start (~/Library/Application Support/Duskboard).
mkdir "$app/Contents/Resources/app"
cat > "$app/Contents/Resources/app/package.json" <<'JSON'
{ "name": "duskboard", "productName": "Duskboard", "private": true, "type": "module", "main": "main.js" }
JSON
main=$(node -p 'JSON.stringify(process.argv[1])' "$here/main.js")
cat > "$app/Contents/Resources/app/main.js" <<JS
// Opens Duskboard from its checkout. Made by electron/mac-app.sh: run it again if the checkout moves.
import { pathToFileURL } from 'node:url'
await import(pathToFileURL($main).href)
JS

# Changing the name and icon breaks Electron's signature; an ad hoc one is what macOS needs to open it on this Mac.
# codesign refuses extended attributes, which the download and the copy leave behind.
xattr -cr "$app"
codesign --force --deep --sign - "$app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
echo "Created $app"

# In the Dock once, after the apps already there.
if ! defaults read com.apple.dock persistent-apps 2>/dev/null | grep -q 'Applications/Duskboard.app/'; then
  url=$(node -p 'require("node:url").pathToFileURL(process.argv[1]).href + "/"' "$app")
  defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict>
    <key>_CFURLString</key><string>$url</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>"
  killall Dock
  echo 'Added Duskboard to the Dock.'
fi
