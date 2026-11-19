import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';
import SlaIndicator from '../../components/superadmin/SlaIndicator.jsx';
import SupportDetailDrawer from './SupportDetailDrawer.jsx';

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m`;
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const TYPE_STYLES = {
  complaint: 'bg-orange-500/10 text-orange-600',
  ticket: 'bg-blue-500/10 text-blue-600',
};

const PRIORITY_STYLES = {
  urgent: 'bg-red-500/10 text-red-600',
  normal: 'bg-gray-100 text-gray-500',
};

const STATUS_MAP = {
  open: { label: 'Open', color: 'bg-blue-500/10 text-blue-600' },
  investigating: { label: 'Investigating', color: 'bg-amber-500/10 text-amber-600' },
  claimed: { label: 'Claimed', color: 'bg-amber-500/10 text-amber-600' },
  escalated: { label: 'Escalated', color: 'bg-red-500/10 text-red-600' },
  resolved: { label: 'Resolved', color: 'bg-emerald-500/10 text-emerald-600' },
  closed: { label: 'Closed', color: 'bg-gray-100 text-gray-500' },
};

/* ─── Kanban Card ──────────────────────────── */
function KanbanCard({ item, onClick }) {
  return (
    <button
      onClick={() => onClick(item)}
      className="w-full rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md"
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${TYPE_STYLES[item.type]}`}>{item.type}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PRIORITY_STYLES[item.priority]}`}>{item.priority}</span>
        <SlaIndicator sla={item.sla} />
      </div>
      <p className="truncate text-sm font-medium text-gray-900">{item.restaurantName}</p>
      <p className="mt-0.5 truncate text-xs text-gray-400">
        {item.type === 'ticket' ? item.subject : item.category?.replace(/_/g, ' ')}
      </p>
      <div className="mt-2 flex items-center justify-between text-[11px] text-gray-400">
        <span>{elapsed(item.createdAt)} ago</span>
        {item.assignedToName && <span>{item.assignedToName}</span>}
      </div>
    </button>
  );
}

/**
 * Query for the queue endpoint. Tickets have no escalated state and the server maps
 * `escalated_or_awaiting` to every claimed ticket, so Escalated is a complaints-only view.
 */
export function buildQueueParams(filters) {
  const params = {};
  if (filters.status) params.status = filters.status;
  if (filters.priority) params.priority = filters.priority;
  if (filters.type) params.type = filters.type;
  if (filters.status === 'escalated_or_awaiting') params.type = 'complaint';
  return params;
}

/* ─── Kanban View ──────────────────────────── */
function KanbanView({ items, onSelect }) {
  const columns = [
    { key: 'open', label: 'Open', filter: (i) => i.status === 'open' },
    { key: 'in_progress', label: 'In Progress', filter: (i) => ['investigating', 'claimed'].includes(i.status) },
    { key: 'escalated', label: 'Escalated', filter: (i) => i.status === 'escalated' },
    { key: 'resolved', label: 'Resolved', filter: (i) => ['resolved', 'closed'].includes(i.status) },
  ];

  return (
    <div className="grid grid-cols-4 gap-4">
      {columns.map((col) => {
        const colItems = items.filter(col.filter);
        return (
          <div key={col.key}>
            <div className="mb-3 flex items-center gap-2">
              <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{col.label}</p>
              <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-gray-400">{colItems.length}</span>
            </div>
            <div className="space-y-2">
              {colItems.map((item) => (
                <KanbanCard key={`${item.type}-${item._id}`} item={item} onClick={onSelect} />
              ))}
              {colItems.length === 0 && (
                <div className="rounded-2xl bg-black/[0.02] py-8 text-center text-xs text-gray-300">Empty</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Table View ──────────────────────────── */
function TableView({ items, onSelect }) {
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="bg-black/[0.02]">
              {['Type', 'Restaurant', 'Category', 'Status', 'Priority', 'SLA', 'Assigned', 'Age'].map((h) => (
                <th key={h} className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const st = STATUS_MAP[item.status] || STATUS_MAP.open;
              return (
                <tr
                  key={`${item.type}-${item._id}`}
                  onClick={() => onSelect(item)}
                  className="cursor-pointer transition-colors hover:bg-black/[0.015]"
                >
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${TYPE_STYLES[item.type]}`}>{item.type}</span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-sm font-medium text-gray-900">{item.restaurantName}</p>
                    {item.type === 'ticket' && <p className="mt-0.5 truncate text-xs text-gray-400 max-w-[200px]">{item.subject}</p>}
                  </td>
                  <td className="px-4 py-3 text-[13px] capitalize text-gray-600">{item.category?.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${st.color}`}>{st.label}</span></td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PRIORITY_STYLES[item.priority]}`}>{item.priority}</span></td>
                  <td className="px-4 py-3"><SlaIndicator sla={item.sla} /></td>
                  <td className="px-4 py-3 text-[13px] text-gray-500">{item.assignedToName || '—'}</td>
                  <td className="px-4 py-3 text-[12px] text-gray-400">{elapsed(item.createdAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Main Page ──────────────────────────── */
export default function SupportQueuePage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('table');
  const [filters, setFilters] = useState({ status: '', priority: '', type: '' });
  const [selectedItem, setSelectedItem] = useState(null);

  const fetchQueue = useCallback(() => {
    const params = buildQueueParams(filters);
    api.get('/superadmin/support-queue', { params })
      .then(({ data }) => setItems(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => { fetchQueue(); }, [fetchQueue]);

  const activeFilters = [filters.status, filters.priority, filters.type].filter(Boolean).length;

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Support Queue</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading...' : `${items.length} item${items.length !== 1 ? 's' : ''}`}
            {activeFilters > 0 && <span className="ml-1.5 text-primary-500">{activeFilters} filter{activeFilters > 1 ? 's' : ''}</span>}
          </p>
        </div>
        <div className="flex gap-1 rounded-full bg-black/[0.04] p-0.5">
          {['table', 'kanban'].map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`rounded-full px-4 py-1.5 text-[13px] font-medium capitalize transition ${
                view === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'type', label: 'Type', options: [{ value: 'complaint', label: 'Complaints' }, { value: 'ticket', label: 'Tickets' }] },
          { key: 'status', label: 'Status', options: [
            { value: 'open', label: 'Open' },
            { value: 'in_progress', label: 'In Progress / Claimed' },
            { value: 'escalated_or_awaiting', label: 'Escalated' },
            { value: 'resolved', label: 'Resolved' },
          ]},
          { key: 'priority', label: 'Priority', options: [{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }] },
        ].map((f) => (
          <select
            key={f.key}
            value={filters[f.key]}
            onChange={(e) => setFilters((prev) => ({ ...prev, [f.key]: e.target.value }))}
            className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
              filters[f.key]
                ? 'bg-primary-500/10 text-primary-600'
                : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}
            style={{
              backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'right 10px center',
            }}
          >
            <option value="">{f.label}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {activeFilters > 0 && (
          <button
            onClick={() => setFilters({ status: '', priority: '', type: '' })}
            className="flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-600"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            Clear
          </button>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">Queue is clear</p>
          <p className="mt-1 text-[13px] text-gray-300">No complaints or tickets match your filters</p>
        </div>
      ) : view === 'kanban' ? (
        <KanbanView items={items} onSelect={setSelectedItem} />
      ) : (
        <TableView items={items} onSelect={setSelectedItem} />
      )}

      {/* Detail Drawer */}
      {selectedItem && (
        <SupportDetailDrawer
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onUpdated={() => { setSelectedItem(null); fetchQueue(); }}
        />
      )}
    </div>
  );
}
