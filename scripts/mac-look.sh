# Temporary, with mac-try.yml: opens the built app on the demo library and takes pictures.
mkdir -p look
demo=$(dirname "$(mktemp -u)")/archilog-demo/small
[ -d "$demo" ] || demo="${TMPDIR%/}/archilog-demo/small"
ls "$demo"
app=$(ls -d target/debug/bundle/macos/*.app)
name=$(basename "$app" .app)
proc=$(basename "$app"/Contents/MacOS/*)
ARCHILOG_DATA_DIR="$demo/data" ARCHILOG_CACHE_DIR="$demo/cache" "$app"/Contents/MacOS/* > look/out.txt 2>&1 &
pid=$!
sleep 12
shot() { screencapture -x "look/$1.png"; }
keys() { osascript -e "tell application \"System Events\" to tell process \"$proc\" to $1" 2>> look/osascript.txt; sleep "${2:-1.5}"; }
osascript -e "tell application \"System Events\" to get name of every process whose background only is false" > look/processes.txt 2>&1
shot 01-start
keys 'set frontmost to true'
keys 'get {position, size} of window 1' > look/window.txt
keys 'get name of every menu bar item of menu bar 1' > look/menus.txt
keys 'get {position, size} of every button of window 1' > look/buttons.txt
keys 'keystroke "," using command down' 2.5; shot 02-settings
keys 'keystroke "1" using command down' 2; shot 03-library
keys 'keystroke "/" using command down' 2; shot 04-shortcuts
keys 'key code 53'
keys 'key code 48'
keys 'key code 124'; keys 'key code 124'; keys 'key code 36' 3; shot 05-viewer
keys 'key code 53'
keys 'keystroke "7" using command down' 5; shot 06-map
keys 'keystroke "8" using command down' 3; shot 07-insights
keys 'keystroke "1" using command down' 2
keys 'click menu item 3 of menu 1 of menu bar item 2 of menu bar 1' 2; shot 08-menu-settings
keys 'keystroke "[" using command down' 2; shot 09-back
keys 'click menu bar item 3 of menu bar 1' 1.5; shot 10-file-menu
keys 'key code 53'
keys 'keystroke "f" using {control down, command down}' 4; shot 11-full-screen
keys 'keystroke "f" using {control down, command down}' 4; shot 12-out-of-full-screen
keys 'set size of window 1 to {1000, 640}' 2; shot 13-small
keys 'keystroke "w" using command down' 2; shot 14-closed
ps -p $pid > look/still-running.txt
osascript -e "tell application \"$name\" to quit" 2>> look/osascript.txt
kill $pid 2>/dev/null
cp -r "$demo/data/logs" look/logs 2>/dev/null
ls look
true
