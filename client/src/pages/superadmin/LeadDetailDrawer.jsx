import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

const FOLLOW_UP_TYPES = ['call', 'email', 'whatsapp', 'demo'];
const FOLLOW_UP_COLORS = { call: 'bg-blue-500/10 text-blue-600', email: 'bg-violet-500/10 text-violet-600', whatsapp: 'bg-emerald-500/10 text-emerald-600', demo: 'bg-amber-500/10 text-amber-600' };

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud Kitchen', restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel', bar_restro: 'Bar + Restro', bar_restro_hotel: 'Bar + Hotel', other: 'Other',
};

const LOST_LABELS = {
  too_expensive: 'Too Expensive', not_ready: 'Not Ready', chose_competitor: 'Chose Competitor',
  no_response: 'No Response', not_a_fit: 'Not a Fit', other: 'Other',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function LeadDetailDrawer({ leadId, onClose, onUpdated, admins }) {
  const [lead, setLead] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [fuForm, setFuForm] = useState({ scheduledAt: '', type: 'call' });
  const [outcomeId, setOutcomeId] = useState(null);
  const [outcomeText, setOutcomeText] = useState('');

  const fetchLead = () => {
    api.get(`/superadmin/leads/${leadId}`)
      .then(({ data }) => setLead(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchLead(); }, [leadId]);

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/leads/${leadId}/notes`, { body: noteBody });
      setNoteBody('');
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAddFollowUp = async () => {
    if (!fuForm.scheduledAt) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/leads/${leadId}/follow-ups`, fuForm);
      setShowFollowUp(false);
      setFuForm({ scheduledAt: '', type: 'call' });
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleCompleteFollowUp = async (fuId) => {
    setSaving(true);
    try {
      await api.patch(`/superadmin/leads/${leadId}/follow-ups/${fuId}/complete`, { outcome: outcomeText });
      setOutcomeId(null);
      setOutcomeText('');
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-gray-900">{lead?.restaurantName || lead?.name || 'Lead'}</h2>
            <p className="text-[13px] text-gray-400">{lead?.city} · {lead?.pipelineStatus?.replace(/_/g, ' ')}</p>
          </div>
          <button onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600">
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !lead ? (
          <div className="p-6 text-center text-gray-400">Failed to load lead</div>
        ) : (
          <div className="space-y-5 px-6 pb-6">
            {/* Contact info */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Contact Info</p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                {lead.name && <div><span className="text-gray-400">Name:</span> <span className="text-gray-700">{lead.name}</span></div>}
                {lead.restaurantName && <div><span className="text-gray-400">Restaurant:</span> <span className="text-gray-700">{lead.restaurantName}</span></div>}
                {lead.email && <div><span className="text-gray-400">Email:</span> <span className="text-gray-700">{lead.email}</span></div>}
                {lead.phone && <div><span className="text-gray-400">Phone:</span> <span className="text-gray-700">{lead.phone}</span></div>}
                {lead.city && <div><span className="text-gray-400">City:</span> <span className="text-gray-700">{lead.city}</span></div>}
                {lead.tableCount && <div><span className="text-gray-400">Tables:</span> <span className="text-gray-700">{lead.tableCount}</span></div>}
                {lead.segment && <div><span className="text-gray-400">Segment:</span> <span className="text-gray-700">{SEGMENT_LABELS[lead.segment] || lead.segment}</span></div>}
                {lead.source && <div><span className="text-gray-400">Source:</span> <span className="text-gray-700 capitalize">{lead.source}</span></div>}
              </div>
            </div>

            {/* Assignee */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Assigned To</p>
              <select
                value={lead.assignedTo || ''}
                onChange={async (e) => {
                  const adminId = e.target.value;
                  const admin = (admins || []).find((a) => a._id === adminId);
                  try {
                    await api.patch(`/superadmin/leads/${leadId}`, {
                      assignedTo: adminId || null,
                      assignedToName: admin?.displayName || null,
                    });
                    fetchLead();
                  } catch { /* ignore */ }
                }}
                className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
              >
                <option value="">Unassigned</option>
                {(admins || []).map((a) => (
                  <option key={a._id} value={a._id}>{a.displayName}</option>
                ))}
              </select>
            </div>

            {/* Lost info */}
            {lead.pipelineStatus === 'lost' && lead.lostReason && (
              <div className="rounded-2xl bg-red-50 px-4 py-3">
                <p className="text-[13px] font-medium text-red-600">Lost: {LOST_LABELS[lead.lostReason] || lead.lostReason}</p>
                {lead.lostComment && <p className="mt-1 text-[13px] text-red-500">{lead.lostComment}</p>}
              </div>
            )}

            {/* Converted info */}
            {lead.pipelineStatus === 'converted' && lead.convertedToRestaurantId && (
              <div className="rounded-2xl bg-emerald-50 px-4 py-3">
                <p className="text-[13px] font-medium text-emerald-600">
                  Converted to: {lead.convertedToRestaurantId.name || 'Restaurant'}
                </p>
              </div>
            )}

            {/* Follow-ups */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">Follow-ups</p>
                <button onClick={() => setShowFollowUp(true)}
                  className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 transition hover:bg-black/[0.06]">
                  + Schedule
                </button>
              </div>
              {(lead.followUps || []).length > 0 ? (
                <div className="space-y-2">
                  {[...lead.followUps].sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).map((fu) => {
                    const isOverdue = !fu.completed && new Date(fu.scheduledAt) < new Date();
                    return (
                      <div key={fu._id} className={`rounded-xl p-3 ${fu.completed ? 'bg-black/[0.02]' : isOverdue ? 'bg-red-50' : 'bg-blue-50'}`}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${FOLLOW_UP_COLORS[fu.type] || 'bg-gray-100 text-gray-500'}`}>{fu.type}</span>
                            <span className="text-[12px] text-gray-500">{new Date(fu.scheduledAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                            {isOverdue && <span className="text-[10px] font-medium text-red-500">OVERDUE</span>}
                            {fu.completed && <span className="text-[10px] font-medium text-emerald-600">DONE</span>}
                          </div>
                          {!fu.completed && (
                            outcomeId === fu._id ? (
                              <div className="flex gap-1">
                                <input type="text" placeholder="Outcome…" value={outcomeText} onChange={(e) => setOutcomeText(e.target.value)}
                                  className="w-32 rounded-lg bg-white px-2 py-1 text-[12px] text-gray-700 focus:outline-none focus:ring-1 focus:ring-gray-900/10" />
                                <button onClick={() => handleCompleteFollowUp(fu._id)} disabled={saving}
                                  className="rounded-lg bg-emerald-500 px-2 py-1 text-[11px] font-medium text-white">Done</button>
                              </div>
                            ) : (
                              <button onClick={() => setOutcomeId(fu._id)}
                                className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 hover:bg-black/[0.06]">
                                Mark Done
                              </button>
                            )
                          )}
                        </div>
                        {fu.outcome && <p className="mt-1 text-[12px] text-gray-500">Outcome: {fu.outcome}</p>}
                        {fu.addedByName && <p className="mt-0.5 text-[11px] text-gray-300">{fu.addedByName}</p>}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[13px] text-gray-300">No follow-ups scheduled</p>
              )}

              {showFollowUp && (
                <div className="mt-2 flex items-center gap-2">
                  <select value={fuForm.type} onChange={(e) => setFuForm((p) => ({ ...p, type: e.target.value }))}
                    className="rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none">
                    {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <input type="datetime-local" value={fuForm.scheduledAt} onChange={(e) => setFuForm((p) => ({ ...p, scheduledAt: e.target.value }))}
                    className="flex-1 rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none" />
                  <button onClick={handleAddFollowUp} disabled={saving || !fuForm.scheduledAt}
                    className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
                  <button onClick={() => setShowFollowUp(false)}
                    className="rounded-full bg-black/[0.04] px-3 py-2 text-[13px] text-gray-400">Cancel</button>
                </div>
              )}
            </div>

            {/* Notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Notes</p>
              {(lead.notesList || []).length > 0 && (
                <div className="mb-3 space-y-2">
                  {[...lead.notesList].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).map((n) => (
                    <div key={n._id} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              {/* Legacy single note */}
              {lead.notes && !lead.notesList?.length && (
                <div className="mb-3 rounded-xl bg-gray-50 p-3">
                  <p className="text-sm text-gray-700">{lead.notes}</p>
                  <p className="mt-1 text-[11px] text-gray-400">Legacy note</p>
                </div>
              )}
              <div className="flex gap-2">
                <input type="text" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add note…"
                  className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
                <button onClick={handleAddNote} disabled={saving || !noteBody.trim()}
                  className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
