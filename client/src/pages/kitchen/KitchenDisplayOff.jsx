// client/src/pages/kitchen/KitchenDisplayOff.jsx
// Shown at /kitchen for an outlet running on printed tickets.
//
// Deliberately a panel and not a redirect: /kitchen is bookmarked on counter
// tablets and bound to the `k` shortcut, and a screen that silently bounces
// elsewhere reads as a bug. This one reads as a setting.
import { Link } from 'react-router-dom';

export default function KitchenDisplayOff() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
      <svg
        xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className="text-gray-400"
      >
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8" /><path d="M12 17v4" />
        <path d="m3 4 18 14" />
      </svg>
      <h2 className="text-lg font-semibold text-gray-900">Kitchen display is off</h2>
      <p className="text-sm text-gray-500">
        This outlet is set to printed tickets only. Orders still print exactly as they do
        now — there is just no screen to work from.
      </p>
      <Link to="/settings/kitchen" className="text-sm font-medium text-primary-600 hover:underline">
        Change this in Settings
      </Link>
    </div>
  );
}
