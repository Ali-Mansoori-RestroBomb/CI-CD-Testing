/**
 * The chain's owners, read-only (spec 2026-10-04 §4.6). Owners are created and
 * removed only by RestroBomb superadmin, so there are no controls here.
 */
export default function ChainOwnersList({ owners }) {
  if (!owners) return null;
  return (
    <section className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-900">Owners</h2>
      <p className="mb-3 text-xs text-gray-500">
        Owners are added and removed by RestroBomb. Contact support to change who owns this chain.
      </p>
      <ul className="divide-y divide-gray-100">
        {owners.map((o) => (
          <li key={o._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-gray-900">
                {o.name || o.email || o.phone}
                {!o.isActive && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">Inactive</span>}
              </p>
              <p className="text-xs text-gray-500">{o.title || 'Owner'}</p>
            </div>
            <div className="text-right text-xs text-gray-500">
              <p>{o.email || o.phone}</p>
              <p>{o.lastLoginAt ? `Last signed in ${new Date(o.lastLoginAt).toLocaleDateString()}` : 'Never signed in'}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
