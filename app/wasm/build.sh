#!/usr/bin/env bash
# Compiles kernels.c to app/www/kernels.wasm.js. Needs clang and wasm-ld (Ubuntu: apt install clang lld).
# The result is committed, so building the app does not need them.
set -euo pipefail
cd "$(dirname "$0")"

OUT=../www/kernels.wasm.js
WASM=$(mktemp)
trap 'rm -f "$WASM"' EXIT

# Without fp-contract nothing is merged into operations with a different rounding
clang --target=wasm32 -O3 -msimd128 -mbulk-memory -mnontrapping-fptoint -ffp-contract=off -Wall -Werror \
  -ffreestanding -nostdlib -Wl,--no-entry -Wl,--export=__heap_base -Wl,-z,stack-size=65536 -Wl,--strip-all \
  -o "$WASM" kernels.c

{
  echo "/* Made by app/wasm/build.sh from kernels.c, do not edit. */"
  echo "// prettier-ignore"
  printf "globalThis.KERNELS_WASM =\n  '"
  base64 -w 0 "$WASM"
  echo "';"
} >"$OUT"
echo "$OUT: $(stat -c %s "$WASM") bytes of WebAssembly"
