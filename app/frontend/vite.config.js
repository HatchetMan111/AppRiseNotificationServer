import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Der Dev-Server proxied /api und /health auf das FastAPI-Backend (Port 8789).
// Der Produktions-Build landet in ../backend/static/ und wird vom
// FastAPI-Server direkt ausgeliefert (kein Node im Container nötig).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../backend/static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 600,
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8789',
      '/health': 'http://127.0.0.1:8789',
    },
  },
})
