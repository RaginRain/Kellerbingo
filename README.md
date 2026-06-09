# Kellerbingo Scanner

An **offline-first** web app (PWA) to scan Kellerbingo tickets with the camera,
read the numbers with on-device OCR, track drawn numbers and instantly see which
tickets are closest to winning.

Everything runs locally in the browser — **no internet connection is required at
runtime**. The OCR engine (Tesseract.js), its WebAssembly core and the English
language model are bundled and served from the same origin.

## Features

- 📷 **Scan tickets** with the phone camera (or pick a photo) and auto-read the
  3×6 number grid plus the serial ("Schein 99/400").
- ✍️ **Add / edit tickets manually** — every field can be a number, a date/text
  label, or empty.
- ✅ **Enter drawn numbers** and see hits crossed off in real time.
- 🏆 **Tickets are sorted by progress** — most crossed numbers first, so the
  closest-to-bingo tickets are always on top.
- 💾 Tickets and drawn numbers are saved locally (survive reloads).
- 📲 Installable as a home-screen app and works fully offline.

## Tech stack

React + TypeScript + Vite + Tailwind CSS + Tesseract.js, packaged as a PWA.

## Run locally

**Prerequisite:** Node.js 18+ (only needed to build/serve — not at runtime).

```bash
npm install      # also vendors the Tesseract OCR assets into public/tess
npm run dev      # open the printed http://localhost:5173 URL
```

> The very first `npm install` downloads `eng.traineddata.gz` once (needs
> internet). After that the app works with no network access. If the download
> was skipped, run `npm run setup:tess` while online.

### Build for production / phone

```bash
npm run build
npm run preview   # serves the production build (use the LAN URL on your phone)
```

Camera access requires a secure context: `localhost` works during development;
for use on a phone over the network, serve it via HTTPS (or install the PWA).

## How OCR mapping works

The captured photo is converted to a high-contrast grayscale image and passed to
Tesseract. Recognised number tokens are clustered into a 3×6 grid by their
position, and the serial is parsed via a `nnn/nnn` pattern. Results are shown in
an editable form so you can quickly fix any misreads before saving.

## Project layout

```
public/tess/          Vendored Tesseract worker, WASM core, language data
scripts/setup-tess.mjs Copies/downloads the OCR assets (runs on install)
src/lib/ocr.ts         OCR + grid mapping
src/lib/bingo.ts       Matching + sort-by-progress logic
src/lib/image.ts       Image loading / preprocessing
src/components/        UI (ticket card, editor, drawn-numbers panel, dialog)
src/App.tsx            App shell and state
samples/               Example ticket photos for testing
```
