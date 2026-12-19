#!/bin/sh
# Sets up Refile's covers: installs shot-scraper in ~/.refile-shots and tells
# Chrome that the Refile extension may use it. Safe to run again.
# Usage: sh install.sh [extension-id]   (the id is worked out if you leave it off)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
EXT="$(dirname "$HERE")"
DIR="$HOME/.refile-shots"
HOSTS="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"

if [ ! -x "$DIR/bin/shot-scraper" ]; then
  echo "Installing shot-scraper into $DIR ..."
  python3 -m venv "$DIR"
  "$DIR/bin/pip" install --quiet --upgrade pip shot-scraper
fi
"$DIR/bin/shot-scraper" install >/dev/null   # downloads its headless browser once

# Chrome names an unpacked extension after its folder path.
ID="${1:-$(python3 -c 'import hashlib,sys;print("".join(chr(97+int(c,16)) for c in hashlib.sha256(sys.argv[1].encode()).hexdigest()[:32]))' "$EXT")}"

sed "1s|.*|#!$DIR/bin/python|" "$HERE/refile-shots.py" > "$DIR/refile-shots.py"
chmod +x "$DIR/refile-shots.py"
cp "$EXT/ready.js" "$DIR/ready.js"
mkdir -p "$HOSTS"
cat > "$HOSTS/com.refile.shots.json" <<JSON
{
  "name": "com.refile.shots",
  "description": "Refile cover screenshots (shot-scraper)",
  "path": "$DIR/refile-shots.py",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$ID/"]
}
JSON
echo "Done. Refile ($ID) can now take covers with shot-scraper. Reload Refile in chrome://extensions."
