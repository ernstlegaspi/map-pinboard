import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import 'dotenv/config'

const semibold = fileURLToPath(import.meta.resolve('@fontsource/roboto/files/roboto-latin-600-normal.woff2'))

export default defineConfig(({ command }) => ({
  root: 'client',
  // Match Fontsource's CSS URL in dev and let Vite fingerprint the same file in production.
  define: {
    'import.meta.env.ROBOTO_SEMIBOLD_URL': JSON.stringify(command === 'serve'
      ? '/@fs/' + normalizePath(semibold)
      : normalizePath(relative('client', semibold))),
  },
  plugins: [react(), tailwind()],
  build: { outDir: '../dist/client', emptyOutDir: true, license: { fileName: 'licenses.md' } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // Express compares the browser's Origin with the original Host on writes.
      '/api': { target: 'http://127.0.0.1:' + (process.env.PORT || 4310), changeOrigin: false },
    },
  },
}))
