import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Where this dev server forwards the API. Overridable because several worktrees
// run a server at once and they cannot all hold one port.
const apiTarget = process.env.DEV_API_TARGET || 'http://localhost:5000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      manifest: {
        name: 'RestroBomb',
        short_name: 'RestroBomb',
        description: 'Restaurant management dashboard',
        theme_color: '#ea580c',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          // PNG 192 + 512 with purpose 'any' are REQUIRED for Chrome/Android to build a
          // standalone WebAPK on "Add to Home screen"; SVG-only fails and degrades to a
          // plain browser shortcut.
          { src: '/icons/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        /**
         * Keep the heavy, non-counter bundles OUT of the precache.
         *
         * The precache is downloaded in full the moment a new build is detected, and
         * every content hash changes on every deploy — so a 4.6 MB manifest meant each
         * till re-pulled the whole app over the shop's mobile data, competing with live
         * orders. None of the bundles below is reachable from Fast POS: PDF/canvas
         * generation, the charting library, the menu editor and the settings screen.
         *
         * They are not lost — sw.js caches lazily-loaded assets on first use, so once a
         * screen has been opened it works offline exactly as before. The difference is
         * that a till which only ever takes orders no longer pays for them.
         */
        globIgnores: [
          '**/jspdf*.js',
          '**/index.es-*.js', // the jspdf ESM chunk — imported only by jspdf.plugin.autotable
          '**/html2canvas*.js',
          '**/CategoricalChart*.js',
          '**/MenuFirst*.js',
          '**/SettingsPage*.js',
          // 404 KB PNG — 88% of every image we precache, for a logo shown on a screen
          // you cannot reach without a network anyway. It should also be shrunk.
          'brand/*.png',
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    /**
     * Dev-only proxy so ONE origin serves the app, the API and the socket —
     * which is how production is shaped, and what testing on a real device
     * needs. A phone cannot reach `localhost:5000`, and the Chotu Android app
     * deliberately holds a single serverUrl for the WebView, /auth/socket-token
     * and /pos/voice/utterance alike.
     *
     * Only relative paths route through here, so a setup with an absolute
     * VITE_API_BASE_URL is unaffected. For device testing set
     * VITE_API_BASE_URL=/api/v1 and leave VITE_SOCKET_URL empty.
     */
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/socket.io': { target: apiTarget, ws: true, changeOrigin: true },
      '/uploads': { target: apiTarget, changeOrigin: true },
    },
  },
});
