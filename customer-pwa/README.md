# TableOS Customer PWA

Standalone PWA that opens when a customer scans the table QR code. Uses the same TableOS API (public endpoints only).

## When it opens

- QR code URL format: `https://<this-app-origin>/r/:restaurantId/t/:tableToken`
- Example: `https://menu.example.com/r/abc123/t/xyz789` — scanning that QR opens this app and loads the menu for that table.

## Tech

- **Vite 5** + **React 18** + **React Router**
- **Tailwind CSS**
- **vite-plugin-pwa** (Workbox): installable PWA, offline-capable shell, runtime cache for public API
- **Axios** for resolve table + public menu; `fetch` for place order

## Setup

```bash
cd customer-pwa
cp .env.example .env
# Set VITE_API_BASE_URL to your TableOS API (e.g. https://api.tableos.app/api/v1)
npm install
npm run dev
```

Dev server: **http://localhost:5174**

## Build and deploy

```bash
npm run build
```

Deploy the `dist/` folder to any static host (Vercel, Netlify, Cloudflare Pages, etc.). Use the **same base URL** for this app when generating QR codes (e.g. `https://menu.yourdomain.com`), and set `CLIENT_URL` (or the QR base) in the main TableOS app to this origin so table QRs point here.

## QR codes

In the main TableOS dashboard, when you download the table QR PDF, the QR links must use this PWA’s base URL. Configure the main app’s `CLIENT_URL` (or the env used for QR generation) to your deployed customer PWA URL (e.g. `https://menu.tableos.app`). Then each QR will be `https://menu.tableos.app/r/:restaurantId/t/:tableToken` and will open this PWA.

## PWA

- **Install:** Users can “Add to Home Screen” from the browser (manifest + theme-color).
- **Manifest:** `public/manifest.json` — name, short_name, theme_color, display standalone, start_url `/`.
- **Service worker:** Not included by default (add one later for offline shell if needed; e.g. Workbox injectManifest).

## Icons

Default icon is `public/favicon.svg`. For better install prompts, add `public/icons/icon-192.png` and `icon-512.png` and extend the `manifest.icons` in `vite.config.js`.
