import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerPWA } from './registerPWA.js';
import './index.css';
import App from './App.jsx';
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';
// Offline mode: start connectivity detection + outbox sync loop (side-effect imports).
import './store/connectionStore.js';
import './services/offlineSync.js';
import './services/hubDiscovery.js';
// Registers the listener that auto-prints a KOT for an order punched during an
// outage. Without this import the listener never registers and the kitchen gets
// no ticket — offline auto-KOT was dead for exactly that reason until 2026-09-04.
import './services/offlinePrint.js';
import { isHubOrigin } from './services/hubOrigin.js';

initSentry();

const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
// Not on a hub: http://192.168.x.x is not a secure context, so navigator.serviceWorker
// does not exist there at all. Nothing to register, and nothing to warn about.
if (!isHubOrigin() && (import.meta.env.PROD || vapidSet)) {
  registerPWA();
}

// On the hub, walk the device back to the cloud once the cloud is stable again and the
// hub has finished uploading what was punched on it. Without this a device stays on the
// hub's reduced dashboard forever after any cloud blip.
if (isHubOrigin()) {
  Promise.all([import('./services/hubReturn.js'), import('./store/connectionStore.js')])
    .then(([ret, conn]) => ret.startReturnToCloud({
      builtInApiBase: import.meta.env.VITE_API_BASE_URL,
      getCart: () => conn.useConnectionStore.getState().pendingCart,
    }))
    .catch(() => { /* never let the return leg break the page */ });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
      <App />
    </SentryErrorBoundary>
  </React.StrictMode>
);
