# Tesseract OCR assets (auto-generated)

This folder is populated by `scripts/setup-tess.mjs` (runs on `npm install`).

Expected files for fully-offline OCR:

- `worker.min.js` — Tesseract.js web worker (copied from `node_modules`)
- `tesseract-core*.wasm` / `*.wasm.js` — WASM OCR engine (copied from `node_modules`)
- `eng.traineddata.gz` — English language model (downloaded once while online)

If `eng.traineddata.gz` is missing, run `npm run setup:tess` while connected to
the internet, or drop the file in here manually. After that, the app needs no
network connection at all.
