function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3 w-3">
      <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3 w-3">
      <path d="M12 9v4M12 17h.01" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
      <path d="M13 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 12H4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StatusPill({ connected }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
        connected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
      }`}
    >
      {connected ? <CheckIcon /> : <AlertIcon />}
      {connected ? 'Connected' : 'Not connected'}
    </span>
  );
}

/**
 * The board that has to be read before the feed below it means anything.
 *
 * A branch whose Google account isn't linked shows zero reviews — identical,
 * from the feed alone, to a branch nobody has reviewed. This board is what
 * tells those two states apart, so it renders above the feed, not below it.
 */
export default function BranchStatusBoard({ branches = [], reviewCounts = {}, onConnect, canConnect = false }) {
  if (!branches.length) {
    return (
      <section className="rounded-xl border border-gray-100 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Branch status</h2>
        <p className="mt-2 text-sm text-gray-400">No branches in this chain yet.</p>
      </section>
    );
  }

  const disconnected = branches.filter((b) => !b.googleConnected);

  return (
    <section className="rounded-xl border border-gray-100 bg-white p-4">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900">Branch status</h2>
        {disconnected.length > 0 ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
            {disconnected.length} {disconnected.length === 1 ? 'branch needs' : 'branches need'} Google connected
          </span>
        ) : (
          <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700">
            All branches connected
          </span>
        )}
      </div>
      <p className="mb-3 text-xs text-gray-500">
        A branch with no Google connection shows zero reviews below — that isn&rsquo;t nobody reviewing it,
        it&rsquo;s the branch not being linked yet.
      </p>

      <ul className="divide-y divide-gray-100">
        {branches.map((b) => (
          <li key={b.restaurantId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-900">{b.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StatusPill connected={b.googleConnected} />
                <span className="text-xs text-gray-500">{reviewCounts[b.restaurantId] ?? 0} reviews</span>
                {b.locationTitle ? <span className="text-xs text-gray-400">{b.locationTitle}</span> : null}
              </div>
            </div>

            {!b.googleConnected ? (
              /* The button only appears for someone who can finish the job.
                 A CMO deliberately does NOT hold `marketing:google` — the
                 preset withholds it so they cannot unlink the chain's Google
                 Business accounts — and they enter branches on a strict
                 allow-list, so the connect flow 403s for them. Showing them a
                 primary CTA that dead-ends is worse than showing none: it
                 reads as the software being broken rather than as a boundary.
                 They get told who can do it instead. */
              canConnect ? (
                <div className="flex flex-col items-end gap-0.5">
                  <button
                    type="button"
                    onClick={() => onConnect?.(b)}
                    className="flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
                  >
                    Connect in {b.name}
                    <ArrowRightIcon />
                  </button>
                  <span className="text-[10px] text-gray-400">Opens {b.name}&rsquo;s Kit</span>
                </div>
              ) : (
                <span className="max-w-[11rem] text-right text-[11px] leading-snug text-gray-500">
                  Ask the chain owner to link this branch&rsquo;s Google account
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
