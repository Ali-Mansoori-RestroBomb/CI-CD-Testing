import { Link } from 'react-router-dom';

export default function BrainUpgradePrompt({ featureLabel, featureDescription }) {
  return (
    <div className="flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-gray-50 p-8 text-center shadow-card">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-gray-200">
          <svg
            className="h-7 w-7 text-gray-500"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden
          >
            <rect x="5" y="11" width="14" height="11" rx="2" />
            <path d="M12 3a4 4 0 00-4 4v4h8V7a4 4 0 00-4-4z" />
          </svg>
        </div>

        <h3 className="mb-2 text-lg font-semibold text-gray-900">
          {featureLabel} requires an upgrade
        </h3>

        {featureDescription && (
          <p className="mb-6 text-sm text-gray-600">{featureDescription}</p>
        )}

        <Link
          to="/settings"
          className="inline-flex items-center justify-center rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2"
        >
          Upgrade Plan
        </Link>
      </div>
    </div>
  );
}
