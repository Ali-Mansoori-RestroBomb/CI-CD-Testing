import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Restrobomb Finder',
        short_name: 'Finder',
        description: 'Find where to eat in Mumbai',
        theme_color: '#0a0a0a',
        background_color: '#0a0a0a',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
        ]
      }
    })
  ],
  server: {
    port: 5180,
    proxy: {
      // /finder/* → Node proxy → Sling :8080. The Node server's default PORT
      // is 5000 (see server/.env.example); override here via FINDER_PROXY_TARGET
      // if you run it elsewhere (audit L4 — was hardcoded to :8000).
      '/finder': {
        target: process.env.FINDER_PROXY_TARGET || 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
  // Also align the PWA manifest background with the canvas color
  // (the original cream-on-white was inherited from scaffold; now dark).
  build: { outDir: 'dist', sourcemap: false },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test-setup.js'
  }
})
