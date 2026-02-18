import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconTable } from '../../components/icons/index.jsx';

const POLL_INTERVAL_MS = 20000;

const BADGE_VARIANT = {
  free: 'success',
  received: 'warning',
  preparing: 'warning',
  ready: 'info',
  pending_bill: 'neutral',
};

function getStatusLabel(status) {
  if (status === 'free') return 'Free';
  if (status === 'pending_bill') return 'Pending bill';
  return status.replace(/_/g, ' ');
}

function TableTile({ table, onTakeOrder, mergedGroupLabel }) {
  const variant = BADGE_VARIANT[table.status] || 'neutral';
  const billRequested = !!table.billRequested;
  const borderColor = billRequested
    ? 'border-amber-400 border-l-amber-500'
    : {
        free: 'border-l-success-500',
        received: 'border-l-amber-500',
        preparing: 'border-l-amber-500',
        ready: 'border-l-blue-500',
        pending_bill: 'border-l-gray-500',
      }[table.status] || 'border-l-gray-400';
  const bgClass = billRequested ? 'bg-amber-50 ring-1 ring-amber-200' : 'bg-white';
  return (
    <div
      className={`min-h-[100px] rounded-xl border p-4 shadow-card transition-shadow duration-200 hover:shadow-card-hover border-l-4 ${borderColor} ${bgClass}`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-lg font-semibold text-gray-900">
          Table {table.tableNumber}
          {table.label ? ` — ${table.label}` : ''}
          <span className="font-normal text-gray-500"> ({table.capacity ?? 4} seats)</span>
          {mergedGroupLabel && (
            <span className="ml-1 text-xs text-gray-500">· {mergedGroupLabel}</span>
          )}
        </span>
        <div className="flex items-center gap-2">
          {billRequested && (
            <Badge variant="warning" className="shrink-0">Asked for bill</Badge>
          )}
          <Badge variant={variant}>{getStatusLabel(table.status)}</Badge>
        </div>
      </div>
      {table.orderNumber && (
        <p className="mt-2 text-sm text-gray-500">Order #{table.orderNumber}</p>
      )}
      {table.hasOpenSession && table.estimatedMinutesUntilFree != null && !billRequested && (
        <p className="mt-1 text-xs text-gray-500">Free in ~{table.estimatedMinutesUntilFree} min</p>
      )}
      {billRequested && (
        <p className="mt-1 text-xs font-medium text-amber-800">Asked for bill — close after billing</p>
      )}
      {table.status === 'pending_bill' && !billRequested && (
        <p className="mt-1 text-xs text-gray-500">Session open — close after billing</p>
      )}
      {onTakeOrder && (
        <Button
          size="sm"
          variant="secondary"
          className="mt-3 w-full"
          onClick={() => onTakeOrder(table.tableId)}
        >
          Take order
        </Button>
      )}
    </div>
  );
}

export default function TableMapPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const isCashier = user?.role === 'cashier';
  const showWaitlist = !isCashier && restaurant && hasPlanFeature(restaurant, 'waitlist');
  const [tables, setTables] = useState([]);
  const [waitingCount, setWaitingCount] = useState(0);
  const [waitlist, setWaitlist] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addPartyOpen, setAddPartyOpen] = useState(false);
  const [addGuestName, setAddGuestName] = useState('');
  const [addPartySize, setAddPartySize] = useState('');
  const [addPartyLoading, setAddPartyLoading] = useState(false);
  const [updateEntryId, setUpdateEntryId] = useState(null);
  const [waitlistQrLoading, setWaitlistQrLoading] = useState(false);
  const [suggestions, setSuggestions] = useState(null);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [mergedGroups, setMergedGroups] = useState([]);

  const fetchTables = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/orders/active-by-table`)
      .then((res) => {
        setTables(res.data.tables || []);
        setWaitingCount(showWaitlist ? (res.data.waitingCount ?? 0) : 0);
        setWaitlist(showWaitlist ? (res.data.waitlist || []) : []);
      })
      .catch(() => setError('Failed to load table map'))
      .finally(() => setLoading(false));
  }, [restaurantId, showWaitlist]);

  useEffect(() => {
    fetchTables();
    const id = setInterval(fetchTables, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [fetchTables]);

  useEffect(() => {
    if (!restaurantId || !showWaitlist) return;
    axios
      .get(`/restaurants/${restaurantId}/merged-tables`)
      .then((res) => setMergedGroups(Array.isArray(res.data) ? res.data : []))
      .catch(() => setMergedGroups([]));
  }, [restaurantId, showWaitlist]);

  const handleAddParty = (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setAddPartyLoading(true);
    axios
      .post(`/restaurants/${restaurantId}/waitlist`, {
        guestName: addGuestName.trim() || undefined,
        partySize: addPartySize.trim() ? Math.max(1, parseInt(addPartySize, 10) || 1) : undefined,
      })
      .then(() => {
        setAddGuestName('');
        setAddPartySize('');
        setAddPartyOpen(false);
        fetchTables();
      })
      .catch(() => setError('Failed to add to waitlist'))
      .finally(() => setAddPartyLoading(false));
  };

  const handleWaitlistUpdate = (entryId, status, tableId) => {
    if (!restaurantId) return;
    setUpdateEntryId(entryId);
    axios
      .patch(`/restaurants/${restaurantId}/waitlist/${entryId}`, { status, tableId })
      .then(() => fetchTables())
      .catch(() => setError('Failed to update waitlist'))
      .finally(() => setUpdateEntryId(null));
  };

  const firstWaitMin = waitlist.length > 0 ? waitlist[0].estimatedWaitMinutes : null;

  const handleDownloadWaitlistQr = () => {
    if (!restaurantId) return;
    setWaitlistQrLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/tables/waitlist-qr-pdf`, { responseType: 'blob' })
      .then((res) => {
        const url = URL.createObjectURL(res.data);
        const w = window.open(url, '_blank');
        if (w) w.focus();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      })
      .catch(() => setError('Failed to download waitlist counter QR'))
      .finally(() => setWaitlistQrLoading(false));
  };

  const handleSuggestSeating = () => {
    if (!restaurantId) return;
    setSuggestionsLoading(true);
    setSuggestions(null);
    axios
      .get(`/restaurants/${restaurantId}/seating-suggestions`)
      .then((res) => setSuggestions(res.data.suggestions || []))
      .catch(() => setError('Failed to load seating suggestions'))
      .finally(() => setSuggestionsLoading(false));
  };

  const tableToMergedLabel = useMemo(() => {
    const m = new Map();
    mergedGroups.forEach((g) => {
      const label = g.label || `Merged (${(g.tableIds || []).length} tables)`;
      (g.tableIds || []).forEach((tid) => m.set((tid?._id ?? tid).toString(), label));
    });
    return m;
  }, [mergedGroups]);

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Table map"
        description="Tables and their current order status. Refreshes every 20s."
      />

      {error && (
        <Alert variant="error" className="mb-6" onDismiss={() => setError('')}>
          {error}
        </Alert>
      )}

      {showWaitlist && (waitingCount > 0 || addPartyOpen) && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-gray-900">{waitingCount} waiting</span>
              {firstWaitMin != null && waitingCount > 0 && (
                <span className="ml-2 text-sm text-gray-500">Next free in ~{firstWaitMin} min</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                loading={waitlistQrLoading}
                onClick={handleDownloadWaitlistQr}
              >
                Download waitlist counter QR
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={suggestionsLoading}
                onClick={handleSuggestSeating}
              >
                Suggest seating
              </Button>
              <Button variant="secondary" onClick={() => setAddPartyOpen((v) => !v)}>
                {addPartyOpen ? 'Cancel' : 'Add party'}
              </Button>
            </div>
          </div>
          {suggestions && suggestions.length > 0 && (
            <div className="mb-4 rounded-lg border border-primary-100 bg-primary-50/50 p-3">
              <p className="mb-2 text-sm font-medium text-gray-700">Who to seat first</p>
              <ul className="space-y-1.5 text-sm">
                {suggestions.map((s) => (
                  <li key={s.waitlistEntryId} className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-gray-900">
                      #{s.position} {s.guestName || '—'} (party of {s.partySize})
                    </span>
                    <span className="text-gray-500">→</span>
                    {s.suggestedTableLabel ? (
                      <span className="text-primary-700">{s.suggestedTableLabel}</span>
                    ) : s.suggestedMergedGroupLabel ? (
                      <span className="text-primary-700">{s.suggestedMergedGroupLabel}</span>
                    ) : (
                      <span className="text-amber-700">{s.reason || 'No table'}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {suggestions && suggestions.length === 0 && (
            <p className="mb-4 text-sm text-gray-500">No waitlist entries or no suggestions.</p>
          )}
          {addPartyOpen && (
            <form onSubmit={handleAddParty} className="mb-4 flex flex-wrap items-end gap-3">
              <Input
                label="Guest name (optional)"
                value={addGuestName}
                onChange={(e) => setAddGuestName(e.target.value)}
                placeholder="Name"
                className="max-w-[180px]"
              />
              <Input
                label="Party size (optional)"
                type="number"
                min={1}
                max={99}
                value={addPartySize}
                onChange={(e) => setAddPartySize(e.target.value)}
                placeholder="2"
                className="max-w-[100px]"
              />
              <Button type="submit" variant="primary" loading={addPartyLoading}>
                Add
              </Button>
            </form>
          )}
          {waitlist.length > 0 && (
            <ul className="space-y-2">
              {waitlist.map((entry) => (
                <li
                  key={entry._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2"
                >
                  <span className="font-medium text-gray-900">
                    #{entry.position}
                    {entry.guestName ? ` — ${entry.guestName}` : ''}
                    {entry.partySize ? ` (${entry.partySize})` : ''}
                  </span>
                  <span className="text-sm text-gray-500">Est. wait ~{entry.estimatedWaitMinutes} min</span>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updateEntryId === entry._id}
                      onClick={() => handleWaitlistUpdate(entry._id, 'seated')}
                    >
                      Seated
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={updateEntryId === entry._id}
                      onClick={() => handleWaitlistUpdate(entry._id, 'cancelled')}
                    >
                      Cancel
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showWaitlist && !addPartyOpen && waitingCount === 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setAddPartyOpen(true)}>
            Add party to waitlist
          </Button>
          <Button variant="ghost" size="sm" loading={waitlistQrLoading} onClick={handleDownloadWaitlistQr}>
            Download waitlist counter QR
          </Button>
          <Button variant="ghost" size="sm" loading={suggestionsLoading} onClick={handleSuggestSeating}>
            Suggest seating
          </Button>
        </div>
      )}

      {showWaitlist && suggestions !== null && !(waitingCount > 0 || addPartyOpen) && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium text-gray-700">Who to seat first</p>
          {suggestions.length === 0 ? (
            <p className="text-sm text-gray-500">No waitlist entries or no matching tables.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {suggestions.map((s) => (
                <li key={s.waitlistEntryId} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-gray-900">
                    #{s.position} {s.guestName || '—'} (party of {s.partySize})
                  </span>
                  <span className="text-gray-500">→</span>
                  {s.suggestedTableLabel ? (
                    <span className="text-primary-700">{s.suggestedTableLabel}</span>
                  ) : s.suggestedMergedGroupLabel ? (
                    <span className="text-primary-700">{s.suggestedMergedGroupLabel}</span>
                  ) : (
                    <span className="text-amber-700">{s.reason || 'No table'}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="h-[100px] w-full rounded-xl" />
          ))}
        </div>
      ) : tables.length === 0 ? (
        <EmptyState
          icon={<IconTable />}
          title="No tables yet"
          description="Add tables in Setup to see them here."
        />
      ) : (
        <>
          {tables.some((t) => t.billRequested) && (
            <div className="mb-6">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-amber-700">
                Asked for bill
              </h2>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                {tables
                  .filter((t) => t.billRequested)
                  .map((t) => (
                    <TableTile
                      key={t.tableId}
                      table={t}
                      onTakeOrder={!isCashier ? (id) => navigate(`/take-order?tableId=${id}`) : undefined}
                      mergedGroupLabel={tableToMergedLabel.get(t.tableId?.toString?.() ?? t.tableId)}
                    />
                  ))}
              </div>
            </div>
          )}
          <div>
            {tables.some((t) => t.billRequested) && (
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
                All tables
              </h2>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {[...tables]
                .sort((a, b) => (b.billRequested ? 1 : 0) - (a.billRequested ? 1 : 0))
                .map((t) => (
                  <TableTile
                    key={t.tableId}
                    table={t}
                    onTakeOrder={!isCashier ? (id) => navigate(`/take-order?tableId=${id}`) : undefined}
                    mergedGroupLabel={tableToMergedLabel.get(t.tableId?.toString?.() ?? t.tableId)}
                  />
                ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
