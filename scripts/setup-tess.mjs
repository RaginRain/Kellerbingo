// Vendors all Tesseract.js runtime assets into ./public/tess so the app runs
// with NO network access. Runs automatically after `npm install` (postinstall)
// and can be re-run with `npm run setup:tess`.
//
// It copies:
//   - the web worker            (tesseract.js/dist/worker.min.js)
//   - the WASM OCR core          (tesseract.js-core/*)
// and downloads once (needs internet only at setup time):
//   - the English language data  (eng.traineddata.gz)
//
// At runtime the app loads these from /tess/* on the same origin, so the
// browser never reaches out to the internet.

import { createRequire } from 'node:module'
import { mkdir, copyFile, readdir, access, writeFile, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const outDir = join(root, 'public', 'tess')

// Mirror of the default tesseract.js language repository. Internet is only
// needed the first time this runs; the file is then committed/served locally.
const LANG_URL = 'https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz'

async function exists(p) {
  try {
    await access(p, constants.F_OK)
    return true
  } catch {
    return false
  }
}

function tryResolve(id) {
  try {
    return require.resolve(id)
  } catch {
    return null
  }
}

async function copyWorker() {
  const workerEntry = tryResolve('tesseract.js')
  if (!workerEntry) {
    console.warn('[setup:tess] tesseract.js not installed yet, skipping worker copy.')
    return
  }
  // workerEntry -> .../tesseract.js/src/index.js (or dist). Find dist/worker.min.js.
  let pkgDir = dirname(workerEntry)
  while (pkgDir !== dirname(pkgDir) && !(await exists(join(pkgDir, 'package.json')))) {
    pkgDir = dirname(pkgDir)
  }
  const worker = join(pkgDir, 'dist', 'worker.min.js')
  if (await exists(worker)) {
    await copyFile(worker, join(outDir, 'worker.min.js'))
    console.log('[setup:tess] copied worker.min.js')
  } else {
    console.warn('[setup:tess] worker.min.js not found at', worker)
  }
}

async function copyCore() {
  const corePkgJson = tryResolve('tesseract.js-core/package.json')
  if (!corePkgJson) {
    console.warn('[setup:tess] tesseract.js-core not installed yet, skipping core copy.')
    return
  }
  const coreDir = dirname(corePkgJson)
  const entries = await readdir(coreDir)
  for (const name of entries) {
    if (name.endsWith('.wasm') || name.endsWith('.wasm.js') || name.endsWith('.js')) {
      if (name === 'package.json') continue
      await copyFile(join(coreDir, name), join(outDir, name))
    }
  }
  console.log('[setup:tess] copied WASM core files')
}

async function downloadLang() {
  const dest = join(outDir, 'eng.traineddata.gz')
  if (await exists(dest)) {
    const s = await stat(dest)
    if (s.size > 100_000) {
      console.log('[setup:tess] eng.traineddata.gz already present, skipping download.')
      return
    }
  }
  console.log('[setup:tess] downloading eng.traineddata.gz ...')
  try {
    const res = await fetch(LANG_URL)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    await writeFile(dest, buf)
    console.log(`[setup:tess] saved eng.traineddata.gz (${(buf.length / 1024 / 1024).toFixed(1)} MB)`)
  } catch (err) {
    console.warn('[setup:tess] Could not download language data:', err.message)
    console.warn('[setup:tess] Run `npm run setup:tess` again while online, or place')
    console.warn('[setup:tess] eng.traineddata.gz manually into public/tess/.')
  }
}

async function main() {
  await mkdir(outDir, { recursive: true })
  await copyWorker()
  await copyCore()
  await downloadLang()
  console.log('[setup:tess] done.')
}

main().catch((err) => {
  console.error('[setup:tess] failed:', err)
  process.exitCode = 0 // never block install
})
