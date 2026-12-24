#!/usr/bin/env bash
# Cria o zip portátil do executável Tauri (sem instalação).
# Uso: bash scripts/build-portable.sh           (compila e empacota)
#      SKIP_BUILD=1 bash scripts/build-portable.sh  (só empacota um binário já compilado)
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="2.0.0"
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  if [ ! -d node_modules ]; then npm install --no-audit --no-fund; fi
  node scripts/prepare-app.mjs
  npx tauri build --no-bundle
fi

case "$(uname -s)" in
  Linux*)  OS="linux";;
  Darwin*) OS="macos";;
  MINGW*|MSYS*|CYGWIN*) OS="windows";;
  *) OS="unknown";;
esac

BIN_DIR="src-tauri/target/release"
if [ "$OS" = "windows" ]; then
  BIN="$BIN_DIR/livro-vivo.exe"
else
  BIN="$BIN_DIR/livro-vivo"
fi
if [ ! -f "$BIN" ]; then
  echo "Binário não encontrado: $BIN. Compile primeiro (npx tauri build --no-bundle)." >&2
  exit 1
fi

STAGE="dist-portable/stage-$OS"
OUT="dist-portable/Livro-Vivo-${VERSION}-${OS}-portable.zip"
rm -rf "$STAGE" "$OUT"
mkdir -p "$STAGE"
cp "$BIN" "$STAGE/"
cp scripts/README-PORTABLE.txt "$STAGE/LEIA-ME.txt"
( cd "$STAGE" && zip -r -q "../$(basename "$OUT")" . )
rm -rf dist-portable/stage-*
echo "[portable] criado $OUT"
