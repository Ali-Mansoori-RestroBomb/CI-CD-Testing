// Customer-app order placed without the phone's location (flags.pwaGeofence,
// 9 Teas #15). A photo of the table QR works from anywhere, so staff check the
// table before approving. Renders nothing for any other order.
export default function LocationNotSharedTag({ order, className = '' }) {
  if (order?.locationCheck?.verdict !== 'no_location') return null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800 ${className}`}>
      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
      Location not shared
    </span>
  );
}
