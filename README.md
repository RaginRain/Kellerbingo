# Kellerbingo Scanner

Kellerbingo Scanner is a small web app that reads Kellerbingo tickets from a
photo, keeps track of the numbers that have been drawn, and shows you which of
your tickets are closest to winning.

It runs entirely in the browser. The OCR engine (Tesseract.js), its WebAssembly
core and the English language data are all bundled with the app, so once it is
installed nothing is loaded from the internet anymore.

A Kellerbingo ticket is a paper slip with a 3x6 grid of numbers and a seventh
column that holds the artwork and a serial like "Schein 99/400". A row counts as
won once all of its numbers have been drawn, and the whole ticket is won once
every row is complete.

## What it does

- Scan a ticket with the camera or pick an existing photo. The app finds the
  ticket in the image, straightens it and reads the number grid and the serial.
- Handle photos with several tickets at once. Each detected ticket is queued and
  reviewed one after another.
- Let you correct the detected corners before reading. A draggable overlay sits
  on top of the photo so the part you align is exactly the part that gets read.
- Pick up the ticket's paper colour from the scan and use it to draw a digital
  copy of the slip that matches the original.
- Add or edit tickets by hand. Each cell can hold a number, a date or text
  label, or nothing.
- Cross off numbers as they are drawn and see hits update live.
- Sort tickets by progress, so the ones with the most crossed-off numbers stay
  at the top.
- Keep everything in the browser's local storage, so your tickets and drawn
  numbers survive a reload.
- Install to the home screen and work without a connection.

## Tech stack

The app is built with React 18 and TypeScript, bundled with Vite 5 and styled
with Tailwind CSS 3. OCR is done with Tesseract.js 5 (WebAssembly), and the
offline/installable behaviour comes from vite-plugin-pwa (Workbox). It is
deployed as a static site on Netlify.

## Getting started

You need Node.js 18 or newer to build and run the app (not at runtime).

```bash
npm install      # also vendors the Tesseract OCR assets into public/tess
npm run dev      # then open the printed http://localhost:5173 URL
```

The first `npm install` runs `scripts/setup-tess.mjs` through a `postinstall`
hook. It copies the Tesseract worker and WASM core out of `node_modules` and
downloads `eng.traineddata.gz` once, which is the only step that needs an
internet connection. After that the app works offline. If the download was
skipped, run `npm run setup:tess` again while online.

To build for production or to test on a phone:

```bash
npm run build     # type-checks with tsc -b, then bundles with Vite
npm run preview   # serves the build; use the LAN URL on your phone
```

Camera access only works in a secure context. `localhost` is fine for
development; on a phone over the network you need HTTPS (or just install the
PWA).

The available scripts are `dev` (start the dev server), `build` (type-check and
bundle into `dist`), `preview` (serve the build, reachable on the LAN) and
`setup:tess` (re-vendor the Tesseract assets).

## How scanning works

The whole pipeline is built so that the region you align on screen is the region
that actually gets read.

1. Load and orient the photo. `loadOrientedImage` in
   [src/lib/image.ts](src/lib/image.ts) bakes the EXIF orientation into the
   pixels and strips the metadata, so the `<img>` you see and the canvas the OCR
   works on share the same pixel space.
2. Detect the ticket. `guessTemplates` in [src/lib/detect.ts](src/lib/detect.ts)
   finds candidate regions. For a single ticket it tries a few detectors (a
   colour-saturation blob, a colour-independent Sobel edge band, and a
   rotated/perspective hull) and keeps the corners whose predicted grid lines
   best match the 7x3 layout.
3. Align. The [GridAligner](src/components/GridAligner.tsx) draws draggable quads
   over each detected ticket so you can nudge the corners before reading.
4. Warp. `warpQuad` applies a perspective transform to flatten each ticket to an
   8:3 canvas at high resolution, which gives the OCR more pixels per digit.
5. Segment and read. `recognizeGrid` in [src/lib/ocr.ts](src/lib/ocr.ts) cuts the
   grid into cells, evens out the lighting (flat-field background subtraction
   plus a per-cell Otsu threshold), isolates each digit's ink while dropping grid
   lines, folds and scratches, and runs Tesseract twice (single character first,
   then a whole-cell fallback). The serial is read from the reticle column.
6. Sample the colour. `sampleTicketColor` averages the saturated pixels of the
   warped ticket to recover its paper colour for the digital copy.
7. Review. The result opens in the [TicketEditor](src/components/TicketEditor.tsx)
   with the detected grid, an annotated overlay and the serial, so you can fix
   any misreads before saving.

Heavily tilted photos can still fool the automatic detection, which is why the
manual grid aligner exists.

## Project layout

```
index.html               App entry HTML
vite.config.ts           Vite + PWA config (offline caching, manifest)
netlify.toml             Netlify build, SPA redirect, service-worker headers
tailwind.config.js       Tailwind setup
scripts/
  setup-tess.mjs         Vendors the Tesseract OCR assets (runs on install)
public/
  favicon.svg            App icon
  tess/                  Vendored Tesseract worker, WASM core, language data
samples/                 Example ticket photos for testing
src/
  main.tsx               React entry and service-worker registration
  App.tsx                App shell, state, scan/edit/draw flow
  types.ts               Ticket / Cell / DraftTicket model
  index.css              Tailwind layers and base styles
  lib/
    detect.ts            Ticket detection, grid geometry, cell segmentation
    ocr.ts               Warp + OCR pipeline, serial parsing, colour sampling
    image.ts             Image loading, EXIF orientation, thumbnails
    bingo.ts             Crossed/missing counts, win rules, sort-by-progress
    storage.ts           Local-storage persistence and id generation
  components/
    GridAligner.tsx       Draggable corner overlay for alignment
    TicketEditor.tsx      Review/edit form (grid, serial, note, colour)
    TicketCard.tsx        Digital copy of the paper slip plus app controls
    DrawnNumbersPanel.tsx Input for drawn numbers (add/remove/undo/reset)
    ConfirmDialog.tsx     Reusable confirmation modal
```

## Offline OCR assets

`scripts/setup-tess.mjs` puts all of the Tesseract runtime files into
`public/tess/` so the app never has to reach the internet:

- `worker.min.js`, the Tesseract.js web worker, copied from `node_modules`
- `tesseract-core*.wasm` and the matching `*.wasm.js`, the WASM OCR engine
- `eng.traineddata.gz`, the English language model, downloaded once while online

These files are committed to the repository so that production builds do not have
to download the large language model again. At runtime they are served from
`/tess/*` on the same origin using fully-qualified URLs, because the blob web
worker cannot resolve root-relative paths. vite-plugin-pwa is configured with a
30 MB cache limit so the language data can be cached for offline use.

## Deployment

The app is a static site. The Netlify config in [netlify.toml](netlify.toml)
runs `npm run build` to produce `dist/`, adds a catch-all redirect to
`index.html` so deep links resolve to the app shell, and sends the service
worker (`sw.js`) with no-cache headers so updates roll out right away. Any other
static host works the same way: build and serve `dist/` over HTTPS.

## Data and privacy

Everything stays on the device. Tickets and drawn numbers live in the browser's
local storage, and photos are processed locally and never uploaded. Clearing the
site data removes all of it.
