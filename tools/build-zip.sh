#!/bin/sh
# Builds dist/clinch.zip for a release: only the files Chrome needs, with manifest.json at the top level.
set -e
cd "$(dirname "$0")/.."
rm -f dist/clinch.zip
mkdir -p dist
zip -X -q -r dist/clinch.zip manifest.json background.js content_espn.js content_sleeper.js \
  sidepanel.html sidepanel.js sidepanel.css lib fonts icons LICENSE -x '*.DS_Store'
unzip -l dist/clinch.zip
