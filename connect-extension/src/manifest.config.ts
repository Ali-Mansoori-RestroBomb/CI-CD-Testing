import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Restrobomb Connect',
  description: 'Bring intelligence to your restaurant — your data, your choice.',
  version: '1.0.0',
  permissions: ['storage', 'alarms', 'activeTab'],
  host_permissions: [
    'https://*.petpooja.com/*',
    'https://api.restrobomb.com/*',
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
