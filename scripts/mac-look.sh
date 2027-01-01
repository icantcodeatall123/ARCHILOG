# Temporary, with mac-try.yml: opens the built app on the demo library and takes pictures.
mkdir -p look
demo=$(dirname "$(mktemp -u)")/archilog-demo/small
[ -d "$demo" ] || demo="${TMPDIR%/}/archilog-demo/small"
ls "$demo"
app=$(ls -d target/debug/bundle/macos/*.app)
name=$(basename "$app" .app)
# The debug bundle holds the development programs too.
proc=$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")
which cliclick || HOMEBREW_NO_AUTO_UPDATE=1 brew install -q cliclick
ARCHILOG_DATA_DIR="$demo/data" ARCHILOG_CACHE_DIR="$demo/cache" "$app/Contents/MacOS/$proc" > look/out.txt 2>&1 &
pid=$!
sleep 10
n=0
shot() { n=$((n + 1)); screencapture -x "look/$(printf %02d $n)-$1.png"; }
keys() { osascript -e "tell application \"System Events\" to tell process \"$proc\" to $1" 2>> look/osascript.txt; sleep "${2:-1.5}"; }
mouse() { cliclick "$@" 2>> look/osascript.txt; sleep 1.5; }
window() { echo "$1: $(keys 'get {position, size} of window 1' 0)" >> look/window.txt; }
keys 'set frontmost to true'
window start; shot start
# Start empty, and no tour.
keys 'key code 36' 2.5; keys 'key code 53'; shot library
keys 'get name of every menu bar item of menu bar 1' > look/menus.txt
for m in 2 3 4 5 6 7; do keys "get name of every menu item of menu 1 of menu bar item $m of menu bar 1" 0 >> look/menus.txt; done
keys 'get {description, position, size} of every button of window 1' > look/buttons.txt
# An image, then the whole screen of it, then the keys of the viewer.
mouse dc:150,380; shot work
mouse dc:150,380; shot viewer
keys 'keystroke "=" using command down'; shot viewer-zoomed
keys 'key code 124'; shot viewer-next
keys 'key code 53'; keys 'key code 53'
keys 'keystroke "," using command down' 2.5; shot settings
keys 'click menu item 1 of menu 1 of menu bar item "Help" of menu bar 1' 2; shot shortcuts
keys 'key code 53'
keys 'keystroke "7" using command down' 5; shot map
keys 'keystroke "8" using command down' 3; shot insights
keys 'keystroke "[" using command down' 3; shot back-on-the-map
keys 'keystroke "k" using command down' 2; shot palette
keys 'key code 53'
keys 'keystroke "1" using command down' 2
keys 'click menu bar item "Archilog" of menu bar 1' 1.5; shot app-menu
keys 'key code 53'
keys 'keystroke "f" using {control down, command down}' 4; window full; shot full-screen
keys 'keystroke "f" using {control down, command down}' 4; window after-full; shot out-of-full-screen
# The bar moves the window, and two clicks on it fill the screen.
keys 'set size of window 1 to {1000, 640}'; window smaller
mouse dd:236,40 w:200 dm:240,44 w:100 dm:250,60 w:100 dm:256,70 w:100 du:256,70; window dragged; shot dragged
mouse dc:256,70; window two-clicks; shot two-clicks
# The red button's neighbour: into the Dock, and back with a click on the icon.
keys 'click (first button of window 1 whose description contains "minimize")' 3; shot minimized
open "$app"; sleep 2; window reopened; shot reopened
keys 'set size of window 1 to {1000, 640}' 2; window small; shot small
keys 'keystroke "w" using command down' 2; shot closed
ps -p $pid > look/still-running.txt
# A size kept from a larger screen.
state=$(find "$HOME/Library/Application Support" -maxdepth 2 -name ".window-state.json" | head -1)
cp "$state" look/window-state.txt
jq '.main += {width: 2400, height: 1500, x: 90, y: 90, maximized: false, fullscreen: false}' "$state" > look/state.json && cp look/state.json "$state"
ARCHILOG_DATA_DIR="$demo/data" ARCHILOG_CACHE_DIR="$demo/cache" "$app/Contents/MacOS/$proc" > look/out2.txt 2>&1 &
pid=$!
sleep 8; window too-large-before; shot too-large-before
osascript -e "tell application \"$name\" to quit" 2>> look/osascript.txt
kill $pid 2>/dev/null
sips -s format png "$app/Contents/Resources/icon.icns" --out look/icon.png > /dev/null
cp -r "$demo/data/logs" look/logs 2>/dev/null
ls look
true
