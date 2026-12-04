#!/usr/bin/env bash
# Idempotent: fetches the model and the transformers.js runtime into models/ and vendor/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
BASE="https://huggingface.co/emgiezet/piitier/resolve/main"
# Optional local copy of the model files (model_int8.onnx, tokenizer.json, ...); unset = download.
CACHE="${PII_MODEL_CACHE:-}"
M="models/piitier"
mkdir -p "$M/onnx" vendor

SIZE=310241821
# fetch SRC (local copy or URL) into DEST via DEST.part, then move into place
fetch() {
  local name="$1" dest="$2"
  rm -f "$dest.part"
  if [ -n "$CACHE" ] && [ -f "$CACHE/model_int8.onnx" ] && [ -f "$CACHE/$name" ]; then
    cp "$CACHE/$name" "$dest.part"
  else
    local remote="$name"
    [ "$name" = model_int8.onnx ] && remote="onnx/model_int8.onnx"
    curl -fL --retry 3 -o "$dest.part" "$BASE/$remote"
  fi
  mv "$dest.part" "$dest"
}

if [ "$(stat -c %s "$M/onnx/model_int8.onnx" 2>/dev/null || echo 0)" != "$SIZE" ]; then
  fetch model_int8.onnx "$M/onnx/model_int8.onnx"
  got="$(stat -c %s "$M/onnx/model_int8.onnx")"
  if [ "$got" != "$SIZE" ]; then
    rm -f "$M/onnx/model_int8.onnx"
    echo "model_int8.onnx has $got bytes, expected $SIZE" >&2
    exit 1
  fi
fi
for f in tokenizer.json tokenizer_config.json config.json; do
  [ -s "$M/$f" ] || fetch "$f" "$M/$f"
done

if [ ! -s vendor/transformers.min.js ] || ! ls vendor/ort/ort-wasm-simd-threaded* >/dev/null 2>&1; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  (cd "$TMP" && npm init -y >/dev/null && npm i @huggingface/transformers@4.3.2 >/dev/null)
  cp "$TMP/node_modules/@huggingface/transformers/dist/transformers.min.js" vendor/transformers.min.js.part
  mv vendor/transformers.min.js.part vendor/transformers.min.js
  rm -rf vendor/ort.part && mkdir vendor/ort.part
  cp "$TMP"/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded* vendor/ort.part/
  rm -rf vendor/ort && mv vendor/ort.part vendor/ort
fi
echo "setup ok"
