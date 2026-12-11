import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import LeadDetailDrawer from './LeadDetailDrawer.jsx';

const STAGES = [
  { key: 'new', label: 'New', color: 'bg-gray-400' },
  { key: 'contacted', label: 'Contacted', color: 'bg-blue-500' },
  { key: 'demo_scheduled', label: 'Demo Scheduled', color: 'bg-violet-500' },
  { key: 'demo_done', label: 'Demo Done', color: 'bg-indigo-500' },
  { key: 'negotiating', label: 'Negotiating', color: 'bg-amber-500' },
  { key: 'converted', label: 'Converted', color: 'bg-emerald-500' },
  { key: 'lost', label: 'Lost', color: 'bg-red-500' },
];

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud', restro: 'Restro',
  restro_hotel: 'R+Hotel', bar_restro: 'Bar+R', bar_restro_hotel: 'B+R+H', other: 'Other',
};

const SEGMENT_COLORS = {
  cafe: 'bg-orange-500/10 text-orange-600',
  qsr: 'bg-blue-500/10 text-blue-600',
  cloud_kitchen: 'bg-violet-500/10 text-violet-600',
  restro: 'bg-emerald-500/10 text-emerald-600',
  other: 'bg-gray-100 text-gray-500',
};

const LOST_REASONS = [
  { value: 'too_expensive', label: 'Too Expensive' },
  { value: 'not_ready', label: 'Not Ready' },
  { value: 'chose_competitor', label: 'Chose Competitor' },
  { value: 'no_response', label: 'No Response' },
  { value: 'not_a_fit', label: 'Not a Fit' },
  { value: 'other', label: 'Other' },
];

function FunnelBar({ metrics }) {
  if (!metrics) return null;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      {[
        { label: 'Total Leads', value: metrics.total },
        { label: 'Conversion Rate', value: `${metrics.conversionRate}%` },
        { label: 'Avg Days to Convert', value: metrics.avgDaysToConvert || '—' },
        { label: 'Converted', value: metrics.converted },
        { label: 'Lost', value: metrics.lost },
      ].map((m) => (
        <div key={m.label} className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
          <p className="mt-1 text-xl font-semibold text-gray-900">{m.value}</p>
        </div>
      ))}
    </div>
  );
}

function LeadCard({ lead, onClick, admins, onAssign }) {
  const isOverdue = lead.nextFollowUp && !lead.nextFollowUp.completed && new Date(lead.nextFollowUp.scheduledAt) < new Date();
  return (
    <div className="w-full rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md">
      <button onClick={() => onClick(lead)} className="w-full text-left">
        <p className="truncate text-sm font-medium text-gray-900">{lead.restaurantName || lead.name}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {lead.segment && (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${SEGMENT_COLORS[lead.segment] || SEGMENT_COLORS.other}`}>
              {SEGMENT_LABELS[lead.segment] || lead.segment}
            </span>
          )}
          {lead.city && <span className="text-[11px] text-gray-400">{lead.city}</span>}
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] text-gray-400">
          <span>{lead.daysInStage != null ? `${lead.daysInStage}d in stage` : ''}</span>
          {lead.nextFollowUp && (
            <span className={isOverdue ? 'font-medium text-red-500' : ''}>
              {lead.nextFollowUp.type} {isOverdue ? 'overdue' : new Date(lead.nextFollowUp.scheduledAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </span>
          )}
        </div>
      </button>
      <select
        value={lead.assignedTo || ''}
        onChange={(e) => {
          e.stopPropagation();
          const adminId = e.target.value;
          const admin = admins.find((a) => a._id === adminId);
          onAssign(lead._id, adminId || null, admin?.displayName || null);
        }}
        onClick={(e) => e.stopPropagation()}
        className="mt-2 w-full rounded-lg bg-black/[0.03] px-2 py-1 text-[11px] text-gray-500 focus:outline-none focus:ring-1 focus:ring-gray-900/10"
      >
        <option value="">Unassigned</option>
        {admins.map((a) => (
          <option key={a._id} value={a._id}>{a.displayName}</option>
        ))}
      </select>
    </div>
  );
}

function LostReasonModal({ onSubmit, onCancel }) {
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-sm rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-3 text-lg font-semibold text-gray-900">Mark as Lost</h3>
        <select value={reason} onChange={(e) => setReason(e.target.value)}
          className="mb-3 w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
          <option value="">Select reason…</option>
          {LOST_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <input type="text" placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500}
          className="mb-4 w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600">Cancel</button>
          <button onClick={() => onSubmit(reason, comment)} disabled={!reason}
            className="rounded-full bg-red-500 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">Mark Lost</button>
        </div>
      </div>
    </div>
  );
}

function CreateLeadModal({ onSubmit, onCancel, saving }) {
  const [form, setForm] = useState({ name: '', restaurantName: '', email: '', phone: '', city: '', tableCount: '', segment: '', source: 'manual' });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-gray-900">New Lead</h2>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input type="text" placeholder="Contact name" value={form.name} onChange={(e) => set('name', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="text" placeholder="Restaurant name" value={form.restaurantName} onChange={(e) => set('restaurantName', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input type="email" placeholder="Email" value={form.email} onChange={(e) => set('email', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="tel" placeholder="Phone" value={form.phone} onChange={(e) => set('phone', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input type="text" placeholder="City" value={form.city} onChange={(e) => set('city', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="number" placeholder="Tables" value={form.tableCount} onChange={(e) => set('tableCount', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <select value={form.segment} onChange={(e) => set('segment', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
              <option value="">Segment</option>
              {Object.entries(SEGMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <select value={form.source} onChange={(e) => set('source', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
            {['website', 'manual', 'referral', 'event', 'social', 'other'].map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600">Cancel</button>
          <button onClick={() => onSubmit({ ...form, tableCount: form.tableCount ? Number(form.tableCount) : undefined })} disabled={saving || (!form.name && !form.restaurantName)}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">{saving ? 'Saving…' : 'Create Lead'}</button>
        </div>
      </div>
    </div>
  );
}

export default function PipelinePage() {
  const userId = useAuthStore((s) => s.user?.id);
  const [leads, setLeads] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedLead, setSelectedLead] = useState(null);
  const [lostTarget, setLostTarget] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState({ segment: '', source: '' });
  const [admins, setAdmins] = useState([]);
  const [assigneeFilter, setAssigneeFilter] = useState(''); // '' = all, 'me' = my leads, or admin._id

  useEffect(() => {
    api.get('/superadmin/admins/active').then(({ data }) => setAdmins(data)).catch(() => {});
  }, []);

  const fetchLeads = useCallback(async () => {
    const params = { limit: 200 };
    if (filters.segment) params.segment = filters.segment;
    if (filters.source) params.source = filters.source;
    if (assigneeFilter === 'me' && userId) {
      params.assignedTo = userId;
    } else if (assigneeFilter && assigneeFilter !== 'me') {
      params.assignedTo = assigneeFilter;
    }
    try {
      const [{ data: l }, { data: m }] = await Promise.all([
        api.get('/superadmin/leads', { params }),
        api.get('/superadmin/leads/funnel'),
      ]);
      let items = l.items;
      // The Kanban groups the full matching set into stage columns client-side — it can't show
      // "leads 51-100" the way a table can, so pull every page (200 at a time) rather than
      // paginating the board itself.
      const seenIds = new Set(items.map((it) => it._id));
      let page = 2;
      while (items.length < l.total) {
        const { data: more } = await api.get('/superadmin/leads', { params: { ...params, page } });
        const freshItems = more.items.filter((it) => !seenIds.has(it._id));
        // Guards parsePagination's MAX_PAGE=1000 clamp: past local page 1000 every request
        // returns the same slice, which would otherwise loop forever re-concatenating
        // duplicates. Stop as soon as a page adds nothing new.
        if (freshItems.length === 0) break;
        freshItems.forEach((it) => seenIds.add(it._id));
        items = items.concat(freshItems);
        page += 1;
      }
      setLeads(items);
      setMetrics(m);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, [filters, assigneeFilter, userId]);

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  const handleStageChange = async (leadId, newStage) => {
    if (newStage === 'lost') {
      setLostTarget(leadId);
      return;
    }
    try {
      await api.patch(`/superadmin/leads/${leadId}/stage`, { pipelineStatus: newStage });
      fetchLeads();
    } catch { /* ignore */ }
  };

  const handleLost = async (reason, comment) => {
    if (!lostTarget) return;
    try {
      await api.patch(`/superadmin/leads/${lostTarget}/stage`, { pipelineStatus: 'lost', lostReason: reason, lostComment: comment });
      setLostTarget(null);
      fetchLeads();
    } catch { /* ignore */ }
  };

  const handleCreate = async (form) => {
    setSaving(true);
    try {
      await api.post('/superadmin/leads', form);
      setShowCreate(false);
      fetchLeads();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAssign = async (leadId, assignedTo, assignedToName) => {
    try {
      await api.patch(`/superadmin/leads/${leadId}`, { assignedTo, assignedToName });
      fetchLeads();
    } catch { /* ignore */ }
  };

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Pipeline</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${leads.length} lead${leads.length !== 1 ? 's' : ''}`}</p>
        </div>
        <button onClick={() => setShowCreate(true)}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Add Lead
        </button>
      </div>

      <FunnelBar metrics={metrics} />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'segment', label: 'Segment', options: Object.entries(SEGMENT_LABELS).map(([k, v]) => ({ value: k, label: v })) },
          { key: 'source', label: 'Source', options: ['website', 'manual', 'referral', 'event', 'social', 'other'].map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) })) },
        ].map((f) => (
          <select key={f.key} value={filters[f.key]} onChange={(e) => setFilters((p) => ({ ...p, [f.key]: e.target.value }))}
            className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
              filters[f.key] ? 'bg-primary-500/10 text-primary-600' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}
            style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
            <option value="">{f.label}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {/* Assignee filter */}
        <button
          onClick={() => setAssigneeFilter((prev) => (prev === 'me' ? '' : 'me'))}
          className={`h-8 rounded-full px-3 text-[13px] font-medium transition ${
            assigneeFilter === 'me'
              ? 'bg-gray-900 text-white'
              : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
          }`}
        >
          My Leads
        </button>
        <select
          value={assigneeFilter === 'me' ? '' : assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
            assigneeFilter && assigneeFilter !== 'me'
              ? 'bg-primary-500/10 text-primary-600'
              : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
          }`}
          style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}
        >
          <option value="">Assignee</option>
          {admins.map((a) => (
            <option key={a._id} value={a._id}>{a.displayName}</option>
          ))}
        </select>
      </div>

      {/* Kanban Board */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-3 overflow-x-auto pb-4">
          {STAGES.map((stage) => {
            const stageLeads = leads.filter((l) => l.pipelineStatus === stage.key);
            return (
              <div key={stage.key} className="min-w-[180px]">
                <div className="mb-3 flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${stage.color}`} />
                  <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{stage.label}</p>
                  <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-gray-400">{stageLeads.length}</span>
                </div>
                <div className="space-y-2">
                  {stageLeads.map((lead) => (
                    <div key={lead._id}>
                      <LeadCard lead={lead} onClick={setSelectedLead} admins={admins} onAssign={handleAssign} />
                      {/* Quick stage buttons */}
                      {stage.key !== 'converted' && stage.key !== 'lost' && (
                        <div className="mt-1 flex gap-1">
                          {STAGES.filter((s) => s.key !== stage.key && s.key !== 'new').slice(0, 3).map((s) => (
                            <button key={s.key} onClick={() => handleStageChange(lead._id, s.key)}
                              className="flex-1 rounded-lg bg-black/[0.03] py-1 text-[9px] font-medium text-gray-400 transition hover:bg-black/[0.06] hover:text-gray-600 truncate">
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {stageLeads.length === 0 && (
                    <div className="rounded-2xl bg-black/[0.02] py-8 text-center text-xs text-gray-300">Empty</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedLead && (
        <LeadDetailDrawer
          leadId={selectedLead._id}
          onClose={() => setSelectedLead(null)}
          onUpdated={() => { setSelectedLead(null); fetchLeads(); }}
          admins={admins}
        />
      )}
      {lostTarget && <LostReasonModal onSubmit={handleLost} onCancel={() => setLostTarget(null)} />}
      {showCreate && <CreateLeadModal onSubmit={handleCreate} onCancel={() => setShowCreate(false)} saving={saving} />}
    </div>
  );
}
