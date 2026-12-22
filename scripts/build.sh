#!/bin/sh
# Bundle the client into dist/ (served as Workers static assets).
set -e
cd "$(dirname "$0")/.."
rm -rf dist
bun build client/index.html --outdir dist --minify
