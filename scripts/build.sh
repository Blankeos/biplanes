#!/bin/sh
# Bundle the client into dist/ (served as Workers static assets), or into the folder given.
set -e
cd "$(dirname "$0")/.."
out="${1:-dist}"
rm -rf "$out"
bun build client/index.html --outdir "$out" --minify
# The link preview is fetched by its full address, so it keeps its name.
cp client/cover-v*.png "$out"/
