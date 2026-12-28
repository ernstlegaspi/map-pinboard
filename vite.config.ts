import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import 'dotenv/config'

export default defineConfig({
  root: 'client',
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
})
