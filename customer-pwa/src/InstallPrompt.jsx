import { useState, useEffect } from 'react';
import { debug } from './debug.js';

const DISMISS_KEY = 'tableos-install-dismissed';

export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showBanner, setShowBanner] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const dismissed = sessionStorage.getItem(DISMISS_KEY);
    debug('InstallPrompt', 'mount', { dismissed: !!dismissed });
    if (dismissed) return;

    let bannerTimer;
    const handler = (e) => {
      debug('InstallPrompt', 'beforeinstallprompt fired, preventDefault + delay 1.5s');
      e.preventDefault();
      setDeferredPrompt(e);
      // Delay showing our banner so we don't show it on a blank/crashed page.
      // We will call prompt() when the user clicks "Add to Home Screen".
      bannerTimer = setTimeout(() => {
        debug('InstallPrompt', 'showing banner');
        setShowBanner(true);
      }, 1500);
    };
    window.addEventListener('beforeinstallprompt', handler);

    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone === true;
    if (standalone) setInstalled(true);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      if (bannerTimer) clearTimeout(bannerTimer);
    };
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') setInstalled(true);
    setShowBanner(false);
    setDeferredPrompt(null);
  };

  const handleDismiss = () => {
    setShowBanner(false);
    sessionStorage.setItem(DISMISS_KEY, '1');
  };

  if (installed || !showBanner) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md rounded-xl border border-primary-200 bg-white p-4 shadow-lg safe-area-inset-bottom">
      <p className="mb-3 text-sm font-medium text-gray-900">Add to Home Screen</p>
      <p className="mb-4 text-xs text-gray-600">
        Install for quick access and a better ordering experience.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleInstall}
          className="flex-1 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white"
        >
          Add to Home Screen
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
