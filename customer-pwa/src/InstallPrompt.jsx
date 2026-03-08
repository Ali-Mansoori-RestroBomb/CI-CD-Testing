import { useState, useEffect } from 'react';
import { debug } from './debug.js';
import { isIOS, isStandalone } from './utils/device.js';

const DISMISS_KEY = 'tableos-install-dismissed';
const IOS_DISMISS_KEY = 'tableos-ios-install-dismissed';
const IOS_DISMISS_PERMANENT_KEY = 'tableos-ios-install-dismissed-permanent';

const IOS_HOW_STEPS = [
  'Tap the Share button at the bottom of Safari.',
  'Scroll and tap "Add to Home Screen".',
  'Tap "Add" in the top right.',
  "Come back from your home screen shortcut to get notifications.",
];

export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showIOSBanner, setShowIOSBanner] = useState(false);
  const [showIOSHowDrawer, setShowIOSHowDrawer] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const standalone = isStandalone();
    if (standalone) setInstalled(true);

    const dismissed = sessionStorage.getItem(DISMISS_KEY);
    debug('InstallPrompt', 'mount', { dismissed: !!dismissed });
    if (dismissed) return;

    let bannerTimer;
    const handler = (e) => {
      debug('InstallPrompt', 'beforeinstallprompt fired, preventDefault + delay 1.5s');
      e.preventDefault();
      setDeferredPrompt(e);
      bannerTimer = setTimeout(() => {
        debug('InstallPrompt', 'showing banner');
        setShowBanner(true);
      }, 1500);
    };
    window.addEventListener('beforeinstallprompt', handler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      if (bannerTimer) clearTimeout(bannerTimer);
    };
  }, []);

  useEffect(() => {
    if (!isIOS() || isStandalone() || installed) return;
    if (sessionStorage.getItem(IOS_DISMISS_KEY) || localStorage.getItem(IOS_DISMISS_PERMANENT_KEY)) return;
    const t = setTimeout(() => setShowIOSBanner(true), 2500);
    return () => clearTimeout(t);
  }, [installed]);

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

  const handleIOSGotIt = () => {
    setShowIOSBanner(false);
    sessionStorage.setItem(IOS_DISMISS_KEY, '1');
  };

  const handleIOSDontShowAgain = () => {
    setShowIOSBanner(false);
    sessionStorage.setItem(IOS_DISMISS_KEY, '1');
    localStorage.setItem(IOS_DISMISS_PERMANENT_KEY, '1');
  };

  if (installed) return null;

  if (showIOSBanner) {
    return (
      <>
        <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md rounded-xl border border-primary-200 bg-white p-4 shadow-lg safe-area-inset-bottom">
          <p className="mb-1 text-sm font-semibold text-gray-900">Get notified when your order is ready</p>
          <p className="mb-4 text-xs text-gray-600">
            Save this page to your home screen to enable live order updates on iPhone.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleIOSGotIt}
              className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white"
            >
              Save to home screen
            </button>
            <button
              type="button"
              onClick={() => setShowIOSHowDrawer(true)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600"
            >
              Show me how →
            </button>
            <button
              type="button"
              onClick={handleIOSDontShowAgain}
              className="rounded-lg border-0 bg-transparent px-3 py-2 text-xs text-gray-500 underline"
            >
              Don&apos;t show again
            </button>
          </div>
        </div>
        {showIOSHowDrawer && (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
            <div className="max-h-[70vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-gray-200 bg-white p-5 shadow-xl">
              <p className="mb-3 font-semibold text-gray-900">Save to home screen</p>
              <ol className="list-decimal list-inside space-y-2 text-sm text-gray-700">
                {IOS_HOW_STEPS.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSHowDrawer(false)}
                className="mt-4 w-full rounded-xl bg-primary-600 py-2 text-sm font-medium text-white"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (!showBanner) return null;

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
