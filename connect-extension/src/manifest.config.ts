import { defineManifest } from '@crxjs/vite-plugin';

// Local-dev only: when VITE_CONNECT_DEV=1 at build time, also allow a local
// server origin so the extension can pair + upload against a dev backend.
// Production builds (no env) are byte-identical to before.
const DEV_HOST = process.env.VITE_CONNECT_DEV
  ? [(process.env.VITE_CONNECT_SERVER_URL || 'http://localhost:8000') + '/*']
  : [];

export default defineManifest({
  manifest_version: 3,
  name: 'Restrobomb Connect',
  description: 'Bring intelligence to your restaurant — your data, your choice.',
  version: '1.0.0',
  permissions: ['storage', 'alarms', 'activeTab'],
  host_permissions: [
    'https://*.petpooja.com/*',
    'https://api.restrobomb.com/*',
    ...DEV_HOST,
  ],
  background: { service_worker: 'src/background/serviceWorker.ts', type: 'module' },
  action: { default_popup: 'src/popup/index.html', default_icon: 'icons/icon-48.png' },
  content_scripts: [
    {
      matches: ['https://*.petpooja.com/*'],
      js: ['src/content/petpoojaEntry.ts'],
      run_at: 'document_idle',
    },
  ],
  icons: { 16: 'icons/icon-16.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
});
