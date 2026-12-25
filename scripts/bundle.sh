#!/bin/sh
# Packs the files a server needs to run a released image, without the source code.
# Usage: scripts/bundle.sh <image with tag> <output .tar.gz>
set -eu
image="${1:?image}"; out="${2:?output file}"
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"; dir="$tmp/plenary"
mkdir -p "$dir/docs" "$dir/backups"
cp -r docker plugins LICENSE "$dir/"
cp docs/self-hosting.md docs/plugins.md "$dir/docs/"
grep -v '^    build: \.$' docker-compose.yml | sed "s|\${PLENARY_IMAGE:-plenary}|\${PLENARY_IMAGE:-$image}|" > "$dir/docker-compose.yml"
tar -czf "$out" -C "$tmp" plenary
rm -r "$tmp"
