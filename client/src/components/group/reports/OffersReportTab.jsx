import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupOffersReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Table({ head, rows, right = [] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>{head.map((h, i) => <th key={i} className={`px-3 py-2 font-medium ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-gray-400">No offers for this period.</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-gray-50">
              {r.map((c, j) => <td key={j} className={`px-3 py-2 ${right.includes(j) ? 'text-right tabular-nums' : ''}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OfferIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3l2 2h4a1 1 0 0 1 1 1v4l2 2-2 2v4a1 1 0 0 1-1 1h-4l-2 2-2-2H3a1 1 0 0 1-1-1v-4l-2-2 2-2V6a1 1 0 0 1 1-1h4l2-2z" />
      <circle cx="7.5" cy="8.5" r="0.75" fill="currentColor" />
      <path d="M7 13l6-6" />
    </svg>
  );
}

function CombinedOffersTable({ combined }) {
  const rows = (combined || []).map((o) => [o.label, o.redemptions ?? 0, inr(o.discountGiven), inr(o.revenueOnOffer)]);
  return <Table head={['Offer', 'Redemptions', 'Discount', 'Revenue on offer']} right={[1, 2, 3]} rows={rows} />;
}

function ExportIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v9M10 12l-3-3M10 12l3-3" /><path d="M4 14v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
    </svg>
  );
}

function ViewIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="10" cy="10" r="2" />
    </svg>
  );
}

function ExportButtons({ onExport }) {
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" onClick={() => onExport('csv')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export CSV
      </button>
      <button type="button" onClick={() => onExport('pdf')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export PDF
      </button>
    </div>
  );
}

function BranchOffersBreakdown({ branches, onOpen }) {
  return (
    <div className="space-y-3">
      {(branches || []).map((b) => (
        <div key={b.restaurantId} className="rounded-lg border border-gray-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-sm font-medium text-gray-800">{b.name}</div>
            <div className="flex items-center gap-2">
              <div className="text-xs text-gray-400">{(b.offers || []).length} offer{(b.offers || []).length === 1 ? '' : 's'}</div>
              <button type="button" onClick={() => onOpen(b)}
                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
                <ViewIcon />View full report
              </button>
            </div>
          </div>
          <Table
            head={['Offer', 'Redemptions', 'Discount', 'Revenue on offer']}
            right={[1, 2, 3]}
            rows={(b.offers || []).map((o) => [o.label, o.redemptions ?? 0, inr(o.discountGiven), inr(o.revenueOnOffer)])}
          />
        </div>
      ))}
    </div>
  );
}

export default function OffersReportTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupOffersReport(range.from, range.to);
      setPayload(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const openBranch = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId },
        restaurantId: r.restaurantId,
        name: r.branchName || branch.name,
        access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Failed to enter branch');
    }
  };

  const handleExport = (format) => {
    window.open(groupReportExportUrl('offers', { from: range.from, to: range.to, format }), '_blank');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
          <OfferIcon />Offers
        </div>
        <ExportButtons onExport={handleExport} />
      </div>

      {payload?.range && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <span className="font-medium text-gray-700">{payload.range.from}</span>
          <span className="text-gray-300">→</span>
          <span className="font-medium text-gray-700">{payload.range.to}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && payload && (
        <div className="space-y-4">
          <CombinedOffersTable combined={payload.combined} />

          <div>
            <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
            <BranchOffersBreakdown branches={payload.branches} onOpen={openBranch} />
          </div>
        </div>
      )}
    </div>
  );
}
