import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { debug } from './debug.js';

debug('Bootstrap', 'main.jsx running', { dev: import.meta.env.DEV });

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

const root = document.getElementById('root');
debug('Bootstrap', 'root element', root ? 'found' : 'MISSING');
if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
  debug('Bootstrap', 'App rendered');
}
