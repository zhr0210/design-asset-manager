#!/bin/sh
set -eu
sandbox=$(mktemp -d)
trap 'rm -f "$sandbox/plugin.js" "$sandbox/sample.mjs" "$sandbox/sdk.ts" && rmdir "$sandbox"' EXIT
cp plugin.js sample.mjs sdk.ts "$sandbox/"
(cd "$sandbox" && node sample.mjs)
