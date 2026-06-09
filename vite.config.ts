import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Everything is bundled/served locally so the app works fully offline.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'tess/**/*'],
      workbox: {
        // The Tesseract language data is large; allow caching big files so OCR
        // keeps working with no network connection.
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,gz,traineddata}'],
      },
      manifest: {
        name: 'Kellerbingo Scanner',
        short_name: 'Kellerbingo',
        description: 'Offline Kellerbingo ticket scanner with on-device OCR.',
        theme_color: '#4c1d95',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        icons: [
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
