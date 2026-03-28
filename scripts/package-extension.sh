#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VER="$(node -p "require('./manifest.json').version")"
OUT_DIR="$ROOT/release"
mkdir -p "$OUT_DIR"
OUT_ZIP="$OUT_DIR/linkedout-feed-filter-v${VER}.zip"
rm -f "$OUT_ZIP"
zip -r "$OUT_ZIP" manifest.json src icons \
  -x "**/.DS_Store" \
  -x "**/*.log"
echo "Packaged: $OUT_ZIP"
