import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  getChainReviews,
  getChainLeads,
  getChainMarketingStats,
  getBranchMarketingStatus,
  enterBranchApi,
} from '../../api/group.js';
import { useAuthStore } from '../../store/authStore.js';
import BranchStatusBoard from '../../components/group/marketing/BranchStatusBoard.jsx';

const ASPECT_LABELS = { ambience: 'Ambience', food: 'Food', service: 'Service' };

function ReviewsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-gray-400">
      <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-4-1L3 20l1-5.5a8.5 8.5 0 1 1 17-3Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ScansIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-gray-400">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3M20 14v3h-3M14 20h3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LeadsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-gray-400">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * The chain-wide Marketing screen for the owner and a CMO.
 *
 * The status board is deliberately the first thing on the page — see
 * BranchStatusBoard. Everything under it (stats, leads, the feed) is only
 * legible once you know which branches are actually reporting.
 */
export default function GroupMarketing() {
  const navigate = useNavigate();
  // Only the chain owner can complete a Google connect — see BranchStatusBoard.
  const isOwner = useAuthStore.getState().user?.role !== 'group_member';
  const [status, setStatus] = useState(null);
  const [stats, setStats] = useState(null);
  const [reviews, setReviews] = useState(null);
  const [leads, setLeads] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getBranchMarketingStatus(),
      getChainMarketingStats(),
      getChainReviews({ limit: 20 }),
      getChainLeads({ limit: 5 }),
    ])
      .then(([statusRes, statsRes, reviewsRes, leadsRes]) => {
        if (cancelled) return;
        setStatus(statusRes);
        setStats(statsRes);
        setReviews(reviewsRes);
        setLeads(leadsRes);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.response?.data?.error || e?.message || 'Could not load the chain marketing data.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: r.role || 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId, modulePerms: r.modulePerms || [] },
        restaurantId: r.restaurantId,
        name: r.branchName || branch.name,
        access: r.access,
      });
      // SPA navigation, matching GroupBranches.jsx:43 — the established way
      // this console enters a branch. An earlier version used
      // window.location.assign, which was a full page reload: it drops the app
      // shell and re-downloads the bundle. That was not a design choice, it was
      // a test harness that rendered this page without a router, so
      // useNavigate() would have thrown.
      navigate('/marketing-kit');
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || `Could not open ${branch.name}.`);
    }
  };

  // Distinct from "loaded and empty" below — a spinner never renders the same
  // markup as a section that genuinely has nothing in it.
  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary-600" />
      </div>
    );
  }

  if (error) {
    return <div className="p-6 text-sm text-red-600">{error}</div>;
  }

  const branches = status?.branches || [];
  const reviewCounts = Object.fromEntries((stats?.reviews?.byBranch || []).map((b) => [b.restaurantId, b.count]));
  const scanBreakdown = stats?.scans?.byBranch || [];
  const reviewRows = reviews?.reviews || [];
  const leadRows = leads?.leads || [];

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <header>
        <h1 className="text-xl font-bold text-gray-900">Marketing</h1>
        <p className="text-sm text-gray-500">Reviews and leads across every branch, in one feed.</p>
      </header>

      <BranchStatusBoard branches={branches} reviewCounts={reviewCounts} onConnect={connect} canConnect={isOwner} />

      <section className="rounded-xl border border-gray-100 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold text-gray-900">This chain</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg bg-gray-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-gray-500"><ReviewsIcon />Reviews</div>
            <p className="mt-1 text-lg font-bold text-gray-900">{stats?.reviews?.total ?? 0}</p>
          </div>
          <div className="rounded-lg bg-gray-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-gray-500"><ScansIcon />QR scans</div>
            <p className="mt-1 text-lg font-bold text-gray-900">{stats?.scans?.total ?? 0}</p>
          </div>
          <div className="rounded-lg bg-gray-50 p-3">
            <div className="flex items-center gap-1.5 text-xs text-gray-500"><LeadsIcon />Leads</div>
            <p className="mt-1 text-lg font-bold text-gray-900">{leads?.total ?? 0}</p>
          </div>
          <div className="rounded-lg bg-gray-50 p-3">
            <p className="text-xs text-gray-500">Branches</p>
            <p className="mt-1 text-lg font-bold text-gray-900">{branches.length}</p>
          </div>
        </div>

        {/* Every branch, including the ones with zero — a branch missing from
            this list reads as fine, and zero is exactly the branch that needs
            attention. */}
        {stats?.reviews?.byBranch?.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs text-gray-400">
                  <th className="pb-1.5 font-medium">Branch</th>
                  <th className="pb-1.5 font-medium">Reviews</th>
                  <th className="pb-1.5 font-medium">QR scans</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stats.reviews.byBranch.map((b) => {
                  const scanRow = scanBreakdown.find((s) => s.restaurantId === b.restaurantId);
                  return (
                    <tr key={b.restaurantId}>
                      <td className="py-1.5 text-gray-900">{b.name}</td>
                      <td className={`py-1.5 ${b.count === 0 ? 'text-gray-400' : 'text-gray-700'}`}>{b.count}</td>
                      <td className={`py-1.5 ${!scanRow || scanRow.count === 0 ? 'text-gray-400' : 'text-gray-700'}`}>
                        {scanRow?.count ?? 0}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 text-sm text-gray-400">No branches to break this down by yet.</p>
        )}
      </section>

      <section className="rounded-xl border border-gray-100 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">Leads</h2>
          <span className="text-xs text-gray-400">{leads?.total ?? 0} total</span>
        </div>
        {leadRows.length ? (
          <ul className="divide-y divide-gray-100">
            {leadRows.map((l) => (
              <li key={l._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <span className="font-medium text-gray-900">{l.name || 'Unknown'}</span>
                  <span className="ml-2 text-xs text-gray-500">{l.branchName}</span>
                  {l.people ? <span className="ml-2 text-xs text-gray-400">~{l.people} people</span> : null}
                </div>
                <span className="text-xs text-gray-400">
                  {l.eventDate ? fmtDate(l.eventDate) : fmtDate(l.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-400">No enquiries yet — leads land here as customers ask for bulk orders or events.</p>
        )}
      </section>

      <section className="rounded-xl border border-gray-100 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">Review feed</h2>
          <span className="text-xs text-gray-400">{reviews?.total ?? 0} total</span>
        </div>
        {reviewRows.length ? (
          <ul className="divide-y divide-gray-100">
            {reviewRows.map((r) => (
              <li key={r._id} className="py-3">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-gray-900">{r.name || 'Anonymous'}</p>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{r.branchName}</span>
                  {(r.aspects || []).map((a) => (
                    <span key={a} className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">
                      {ASPECT_LABELS[a] || a}
                    </span>
                  ))}
                  {r.googleClicked ? (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-700">Posted to Google</span>
                  ) : null}
                  <span className="ml-auto text-[11px] text-gray-400">{fmtDate(r.createdAt)}</span>
                </div>
                {r.selectedText || r.freeText ? (
                  <p className="text-sm text-gray-700">{r.selectedText || r.freeText}</p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-400">
            No reviews yet. Check the status board above — a disconnected branch is often why.
          </p>
        )}
      </section>
    </div>
  );
}
