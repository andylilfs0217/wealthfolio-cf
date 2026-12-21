#!/usr/bin/env bash
# Builds the engine to Wasm: src/engine/ for the Worker, src/engine/node/ for scripts/parity.mjs.
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown
rm -rf ../src/engine
wasm=target/wasm32-unknown-unknown/release/portfolio_engine_wasm.wasm
wasm-bindgen --target web --out-dir ../src/engine "$wasm"
wasm-bindgen --target experimental-nodejs-module --out-dir ../src/engine/node "$wasm"
ls -l ../src/engine/*.wasm
