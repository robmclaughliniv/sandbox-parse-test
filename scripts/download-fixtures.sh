#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/fixtures"
BASE="https://raw.githubusercontent.com/etothepii4/satisfactory-file-parser/main/src/test"
for f in \
  269.sav 265.sav 264_ohne_Mods.sav Dunarr-076.sav \
  Another-1-2.sav Ported-11-to-12-Exp.sav Fresh-1.1-Dismantled.sav \
  Release-032.sav pep-modtest-1.sav Dunarr-019.sav Dunarr-027.sav; do
  echo "Fetching $f"
  curl -fsSL "$BASE/$f" -o "$ROOT/fixtures/$f"
done
echo "Done."