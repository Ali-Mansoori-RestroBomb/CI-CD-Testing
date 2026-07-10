import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App.jsx';
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';
// Offline mode: start connectivity detection + outbox sync loop (side-effect imports).
import './store/connectionStore.js';
import './services/offlineSync.js';

initSentry();

const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
if (import.meta.env.PROD || vapidSet) {
  registerSW({ immediate: true });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
      <App />
    </SentryErrorBoundary>
  </React.StrictMode>
);
