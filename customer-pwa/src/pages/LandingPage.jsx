export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-gray-50 via-white to-primary-50/30 px-6">
      <div className="mx-auto max-w-sm text-center">
        {/* QR icon */}
        <div
          className="mx-auto mb-8 flex h-24 w-24 items-center justify-center rounded-2xl bg-primary-100 shadow-inner ring-2 ring-primary-200/60"
          aria-hidden
        >
          <svg
            className="h-12 w-12 text-primary-600"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
            />
          </svg>
        </div>
        <h1 className="mb-3 text-xl font-semibold tracking-tight text-gray-900">
          Scan to order
        </h1>
        <p className="text-base leading-relaxed text-gray-600">
          Scan the QR code at your table to open the menu and place your order.
        </p>
        <p className="mt-6 text-sm text-gray-500">
          No app download needed — order straight from your browser.
        </p>
      </div>
    </div>
  );
}
