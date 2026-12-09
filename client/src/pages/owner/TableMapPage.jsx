import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { clearTableSession } from '../../api/spotmap.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { hasPlanFeature } from '../../config/plans.js';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import ChotuStrip from '../../components/chotu/ChotuStrip.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconTable } from '../../components/icons/index.jsx';
import { getLabels } from '../../utils/labels.js';
import { isSessionBillPrinterReady } from '../../utils/billPrinterReady.js';
import { dispatchPrint } from '../../services/printDispatcher.js';
import BillManagementModal from '../../components/owner/BillManagementModal.jsx';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';

// Was the ONLY signal this page had (no socket listener existed at all) — now
// mostly a safety net in case a socket silently dies on a tab left open for days,
// same reasoning as SpotMapPage's 15s fallback (SpotMapPage.jsx:315-318). But it's
// NOT purely a safety net: none of the socket events this page listens for fire
// when the waitlist changes, so this poll is still the only refresh mechanism for
// the waitlist panel (waitingCount/waitlist state, also populated by fetchTables).
const POLL_INTERVAL_MS = 30000;

const BADGE_VARIANT = {
  free: 'success',
  received: 'warning',
  preparing: 'warning',
  ready: 'info',
  pending_bill: 'neutral',
  seated: 'neutral',
  bill_due: 'neutral',
  bill_asked: 'neutral',
  bill_printed: 'info',
  pending_captain: 'warning',
};

function getStatusLabel(status) {
  if (status === 'free') return 'Free';
  if (status === 'pending_bill') return 'Pending bill';
  if (status === 'seated') return 'Seated';
  if (status === 'bill_due') return 'Bill due';
  if (status === 'bill_asked') return 'Bill asked';
  if (status === 'bill_printed') return 'Bill printed';
  if (status === 'pending_captain') return 'Pending captain';
  return status.replace(/_/g, ' ');
}

// pending_bill is the flag-off value; with flags.tableBillStates the server
// sends bill_due / bill_printed instead, so the settle button gates on all three.
// seated is deliberately absent - it gets its own Clear table action.
const BILL_GATE_STATUSES = ['pending_bill', 'bill_due', 'bill_printed'];

const BILL_WAITING_THRESHOLD_MIN = 3;
function billWaitingMinutes(billRequestedAt) {
  if (!billRequestedAt) return null;
  const at = new Date(billRequestedAt).getTime();
  const min = Math.floor((Date.now() - at) / 60000);
  return min >= 0 ? min : null;
}

function elapsedLabel(startedAt) {
  if (!startedAt) return null;
  const min = Math.floor((Date.now() - new Date(startedAt).getTime()) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

function TableTile({
  table,
  labels,
  isCafe,
  onTakeOrder,
  onBillDone,
  billDoneLoading,
  onClearTable,
  mergedGroupLabel,
  showOccupiedToggle,
  onToggleOccupied,
  occupancyToggling,
  onManageBill,
  canManageBill,
}) {
  const variant = BADGE_VARIANT[table.status] || 'neutral';
  const billRequested = !!table.billRequested;
  const canMarkBillDone =
    table.hasOpenSession &&
    table.sessionPaymentStatus !== 'paid' &&
    (billRequested || BILL_GATE_STATUSES.includes(table.status));
  const orderingEnabled = table.orderingEnabled !== false;
  const borderColor = billRequested
    ? 'border-amber-400 border-l-amber-500'
    : {
        free: 'border-l-success-500',
        received: 'border-l-amber-500',
        preparing: 'border-l-amber-500',
        ready: 'border-l-blue-500',
        pending_bill: 'border-l-gray-500',
        seated: 'border-l-gray-400',
        bill_due: 'border-l-gray-500',
        bill_asked: 'border-l-gray-500',
        bill_printed: 'border-l-violet-500',
        pending_captain: 'border-l-purple-500',
      }[table.status] || 'border-l-gray-400';
  const bgClass = billRequested ? 'bg-amber-50 ring-1 ring-amber-200' : 'bg-white';
  const typeLabel = table.tableType === 'counter' ? (table.label || 'Counter') : table.tableType === 'room' ? 'Room' : (labels?.table ?? 'Table');
  return (
    <div
      className={`min-h-[100px] rounded-xl border p-4 shadow-card transition-shadow duration-200 hover:shadow-card-hover border-l-4 ${borderColor} ${bgClass}`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-lg font-semibold text-gray-900">
          {table.tableType === 'counter' ? typeLabel : (
            <>
              {typeLabel} {table.tableNumber}
              {table.label ? ` — ${table.label}` : ''}
              {table.tableType === 'room' && table.floorOrWing ? ` · ${table.floorOrWing}` : ''}
              <span className="font-normal text-gray-500"> ({table.capacity ?? 4} {table.tableType === 'room' ? 'guests' : 'seats'})</span>
            </>
          )}
          {mergedGroupLabel && (
            <span className="ml-1 text-xs text-gray-500">· {mergedGroupLabel}</span>
          )}
        </span>
        <div className="flex items-center gap-2 flex-wrap">
          {billRequested && (
            <Badge variant="warning" className="shrink-0">Asked for bill</Badge>
          )}
          {table.returningGuest && (
            <Badge variant="neutral" className="shrink-0">Returning</Badge>
          )}
          {table.hasManualDiscount && (
            <Badge variant="info" className="shrink-0">Mgr discount</Badge>
          )}
          <Badge variant={variant}>{getStatusLabel(table.status)}</Badge>
        </div>
      </div>
      {showOccupiedToggle && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-xs text-gray-600">Ordering:</span>
          <div className="flex rounded-lg border border-gray-200 p-0.5">
            <button
              type="button"
              disabled={occupancyToggling}
              onClick={() => onToggleOccupied(table.tableId, false)}
              className={`rounded-md px-2 py-1 text-xs font-medium ${!orderingEnabled ? 'bg-gray-200 text-gray-900' : 'text-gray-600'}`}
            >
              Off
            </button>
            <button
              type="button"
              disabled={occupancyToggling}
              onClick={() => onToggleOccupied(table.tableId, true)}
              className={`rounded-md px-2 py-1 text-xs font-medium ${orderingEnabled ? 'bg-success-100 text-success-800' : 'text-gray-600'}`}
            >
              On
            </button>
          </div>
          {orderingEnabled ? (
            <span className="text-xs text-success-600">Orders allowed</span>
          ) : (
            <span className="text-xs text-amber-600">Blocked</span>
          )}
        </div>
      )}
      {isCafe && table.hasOpenSession ? (
        <div className="mt-2 space-y-1">
          {table.customerName && (
            <p className="text-sm font-medium text-gray-800">{table.customerName}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            {table.sessionStartedAt && <span>{elapsedLabel(table.sessionStartedAt)} seated</span>}
            {table.runningTotal > 0 && <span className="font-semibold text-gray-700">₹{table.runningTotal}</span>}
          </div>
          {table.orderNumber && (
            <p className="text-xs text-gray-400">#{table.orderNumber}</p>
          )}
        </div>
      ) : (
        <>
          {table.orderNumber && (
            <p className="mt-2 text-sm text-gray-500">Order #{table.orderNumber}</p>
          )}
          {table.hasOpenSession && table.estimatedMinutesUntilFree != null && (
            <p className="mt-1 text-xs text-gray-500">
              {table.estimatedMinutesUntilFree <= 5 ? 'Free soon' : `Free in ${table.estimatedMinutesUntilFree} min`}
            </p>
          )}
        </>
      )}
      {billRequested && (
        <p className="mt-1 text-xs font-medium text-amber-800">
          Asked for bill — close after billing
          {table.billRequestedAt && (() => {
            const waitMin = billWaitingMinutes(table.billRequestedAt);
            if (waitMin != null && waitMin >= BILL_WAITING_THRESHOLD_MIN) {
              return <span className="block mt-0.5 text-amber-700">Waiting {waitMin} min</span>;
            }
            return null;
          })()}
        </p>
      )}
      {BILL_GATE_STATUSES.includes(table.status) && !billRequested && (
        <p className="mt-1 text-xs text-gray-500">Session open — close after billing</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {canManageBill && onManageBill && table.hasOpenSession && (
          <Button size="sm" variant="ghost" className="w-full" onClick={() => onManageBill(table.tableId)}>
            Manage bill
          </Button>
        )}
        {canMarkBillDone && onBillDone && (
          <Button
            size="sm"
            variant="primary"
            className="flex-1 min-w-0"
            onClick={() => onBillDone(table.tableId)}
            loading={billDoneLoading}
            disabled={billDoneLoading}
          >
            Bill done
          </Button>
        )}
        {table.status === 'seated' && onClearTable && (
          <Button
            size="sm"
            variant="secondary"
            className="flex-1 min-w-0"
            onClick={() => onClearTable(table.tableId)}
            loading={billDoneLoading}
            disabled={billDoneLoading}
          >
            Clear table
          </Button>
        )}
        {onTakeOrder && (
          <Button
            size="sm"
            variant="secondary"
            className={canMarkBillDone && onBillDone ? 'flex-1 min-w-0' : 'w-full'}
            onClick={() => onTakeOrder(table.tableId)}
          >
            Take order
          </Button>
        )}
      </div>
    </div>
  );
}

export default function TableMapPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const isCashier = user?.role === 'cashier';
  const canManageBill = user?.role === 'owner' || user?.role === 'manager';
  const showWaitlist = !isCashier && restaurant && hasPlanFeature(restaurant, 'waitlist');
  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'tablemap' });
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
  const [seatEntryId, setSeatEntryId] = useState(null);
  const [waitlistQrLoading, setWaitlistQrLoading] = useState(false);
  const [suggestions, setSuggestions] = useState(null);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [mergedGroups, setMergedGroups] = useState([]);
  const [allTables, setAllTables] = useState([]);
  const [createMergedOpen, setCreateMergedOpen] = useState(false);
  const [createMergedTableIds, setCreateMergedTableIds] = useState([]);
  const [createMergedLabel, setCreateMergedLabel] = useState('');
  const [createMergedSaving, setCreateMergedSaving] = useState(false);
  const [deleteMergedId, setDeleteMergedId] = useState(null);

  const [requireTableOccupancy, setRequireTableOccupancy] = useState(false);
  const [requireTableOccupancySaving, setRequireTableOccupancySaving] = useState(false);
  const [occupancyTogglingId, setOccupancyTogglingId] = useState(null);
  const [billDoneTableId, setBillDoneTableId] = useState(null);
  const [billDonePromptTableId, setBillDonePromptTableId] = useState(null);
  const [billDoneFlow, setBillDoneFlow] = useState(null);
  const [billDoneSuccess, setBillDoneSuccess] = useState('');
  const [billManageTable, setBillManageTable] = useState(null);
  const [tableMapTab, setTableMapTab] = useState('dine_in');

  const displayedTables = useMemo(() => {
    if (tableMapTab === 'rooms') return tables.filter((t) => t.tableType === 'room');
    return tables.filter((t) => t.tableType !== 'room' || !t.tableType);
  }, [tables, tableMapTab]);
  const showRoomTab = restaurant && hasPlanFeature(restaurant, 'roomService');
  const isCafe = restaurant?.segment === 'cafe';
  const labels = useMemo(() => getLabels(restaurant?.segment), [restaurant?.segment]);
  const tableDisplayName = (t) =>
    t.tableType === 'counter' ? (t.label || 'Counter') : t.tableType === 'room' ? `Room ${t.tableNumber}` : `${labels?.table ?? 'Table'} ${t.tableNumber}`;

  const billDoneShowInvoicePrint = restaurant && hasPlanFeature(restaurant, 'invoice');
  const billDonePrinterReady = isSessionBillPrinterReady(restaurant?.settings);

  const billDonePromptTable = useMemo(() => {
    if (!billDonePromptTableId) return null;
    return tables.find((t) => (t.tableId?.toString?.() ?? t.tableId) === billDonePromptTableId) || null;
  }, [tables, billDonePromptTableId]);

  const fetchTables = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/orders/active-by-table`)
      .then((res) => {
        setTables(res.data.tables || []);
        setRequireTableOccupancy(!!res.data.requireTableOccupancy);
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

  // Same 2s throttle shape as SpotMapPage's refreshGridThrottled — a burst of
  // order events (e.g. three items punched in the same second) must not
  // stampede this into three back-to-back GETs. Trailing-edge: a call that
  // arrives inside the 2s window is deferred to fire once the window ends,
  // instead of being dropped — so the last event of a burst is never lost.
  const lastSocketRefreshRef = useRef(0);
  const pendingRefreshTimeoutRef = useRef(null);
  const refreshTablesThrottled = useCallback(() => {
    const now = Date.now();
    const elapsed = now - lastSocketRefreshRef.current;
    if (elapsed >= 2000) {
      lastSocketRefreshRef.current = now;
      fetchTables();
      return;
    }
    if (pendingRefreshTimeoutRef.current) return; // already scheduled
    pendingRefreshTimeoutRef.current = setTimeout(() => {
      pendingRefreshTimeoutRef.current = null;
      lastSocketRefreshRef.current = Date.now();
      fetchTables();
    }, 2000 - elapsed);
  }, [fetchTables]);

  useEffect(() => () => {
    if (pendingRefreshTimeoutRef.current) clearTimeout(pendingRefreshTimeoutRef.current);
  }, []);

  useEffect(() => {
    if (!socket) return;
    const onEvent = () => refreshTablesThrottled();
    socket.on('order:new', onEvent);
    socket.on('order:updated', onEvent);
    socket.on('table:updated', onEvent);
    socket.on('bill:requested', onEvent);
    return () => {
      socket.off('order:new', onEvent);
      socket.off('order:updated', onEvent);
      socket.off('table:updated', onEvent);
      socket.off('bill:requested', onEvent);
    };
  }, [socket, refreshTablesThrottled]);

  const fetchMergedGroups = useCallback(() => {
    if (!restaurantId || !showWaitlist) return;
    axios
      .get(`/restaurants/${restaurantId}/merged-tables`)
      .then((res) => setMergedGroups(Array.isArray(res.data) ? res.data : []))
      .catch(() => setMergedGroups([]));
  }, [restaurantId, showWaitlist]);

  useEffect(() => {
    fetchMergedGroups();
  }, [fetchMergedGroups]);

  useEffect(() => {
    if (!restaurantId || !showWaitlist) return;
    axios
      .get(`/restaurants/${restaurantId}/tables`)
      .then((res) => setAllTables(Array.isArray(res.data) ? res.data : []))
      .catch(() => setAllTables([]));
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

  const handleRequireTableOccupancyChange = (enabled) => {
    if (!restaurantId) return;
    setRequireTableOccupancySaving(true);
    axios
      .patch('/restaurants/me', { settings: { requireTableOccupancy: enabled } })
      .then(() => {
        setRequireTableOccupancy(enabled);
        fetchTables();
      })
      .catch(() => setError('Failed to update setting'))
      .finally(() => setRequireTableOccupancySaving(false));
  };

  const handleToggleTableOccupied = (tableId, nextOrderingEnabled) => {
    if (!restaurantId) return;
    setOccupancyTogglingId(tableId);
    axios
      .patch(`/restaurants/${restaurantId}/tables/${tableId}`, { orderingEnabled: nextOrderingEnabled })
      .then(() => fetchTables())
      .catch(() => setError('Failed to update table'))
      .finally(() => setOccupancyTogglingId(null));
  };

  // Seated = QR scanned, nothing ordered. Ends the session without recording a
  // paid one (the server only does that when there are no live orders).
  const handleClearTable = (tableId) => {
    if (!restaurantId) return;
    if (!window.confirm('Clear this table? This ends the session - nothing was ordered.')) return;
    const id = tableId?.toString?.() ?? tableId;
    setBillDoneTableId(id);
    setError('');
    clearTableSession(restaurantId, id)
      .then(() => {
        setBillDoneSuccess('Table cleared.');
        setTimeout(() => setBillDoneSuccess(''), 4000);
        fetchTables();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to clear table'))
      .finally(() => setBillDoneTableId(null));
  };

  const openBillDonePrompt = (tableId) => {
    if (!restaurantId) return;
    const id = tableId?.toString?.() ?? tableId;
    setError('');
    setBillDoneSuccess('');
    setBillDonePromptTableId(id);
  };

  const closeBillDonePrompt = () => {
    setBillDonePromptTableId(null);
  };

  const markBillDoneOnly = () => {
    if (!restaurantId || !billDonePromptTableId) return;
    const id = billDonePromptTableId;
    setBillDoneTableId(id);
    setBillDoneFlow('mark');
    setError('');
    axios
      .post(`/restaurants/${restaurantId}/tables/${id}/bill-done`)
      .then(() => {
        setBillDonePromptTableId(null);
        setBillDoneSuccess('Table closed — bill marked done.');
        setTimeout(() => setBillDoneSuccess(''), 4000);
        fetchTables();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to mark bill done'))
      .finally(() => {
        setBillDoneTableId(null);
        setBillDoneFlow(null);
      });
  };

  const printBillThenMarkDone = () => {
    if (!restaurantId || !billDonePromptTableId) return;
    const id = billDonePromptTableId;
    setBillDoneTableId(id);
    setBillDoneFlow('print');
    setError('');

    const finishBillDone = () =>
      axios.post(`/restaurants/${restaurantId}/tables/${id}/bill-done`).then(() => {
        setBillDonePromptTableId(null);
        setBillDoneSuccess('Invoice sent to printer; table closed.');
        setTimeout(() => setBillDoneSuccess(''), 4000);
        fetchTables();
      });

    const clearFlow = () => {
      setBillDoneTableId(null);
      setBillDoneFlow(null);
    };

    dispatchPrint({ restaurant, bill: { tableId: id }, type: 'invoice', source: 'invoice-print' })
      .then(() => finishBillDone())
      .catch((err) => setError(err.message || 'Failed to print or close table'))
      .finally(clearFlow);
  };

  const handleDownloadWaitlistQr = () => {
    if (!restaurantId) return;
    setWaitlistQrLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/tables/waitlist-qr-pdf`, { responseType: 'blob' })
      .then((res) => {
        const blob = new Blob([res.data], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = res.headers['content-disposition']?.match(/filename="?([^"]+)"?/)?.[1] || 'waitlist-counter-qr.pdf';
        link.click();
        URL.revokeObjectURL(url);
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
      .then((res) => setSuggestions(res.data))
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

  const occupiedTableIds = useMemo(
    () => new Set(tables.filter((t) => t.status !== 'free').map((t) => (t.tableId?.toString?.() ?? t.tableId).toString())),
    [tables]
  );
  const tableIdToNumber = useMemo(() => new Map(tables.map((t) => [(t.tableId?.toString?.() ?? t.tableId).toString(), t.tableNumber])), [tables]);

  const openManageBill = (tableId) => {
    const id = tableId?.toString?.() ?? tableId;
    const row = tables.find((t) => (t.tableId?.toString?.() ?? t.tableId) === id);
    setBillManageTable({
      _id: id,
      tableNumber: row?.tableNumber ?? tableIdToNumber.get(id),
    });
  };
  const dineInTableIdSet = useMemo(
    () => new Set(tables.filter((t) => t.tableType !== 'room').map((t) => (t.tableId?.toString?.() ?? t.tableId).toString())),
    [tables]
  );
  const freeMergedGroups = useMemo(
    () =>
      mergedGroups.filter((group) => {
        const ids = (group.tableIds || []).map((tid) => (tid?._id ?? tid).toString());
        return ids.length >= 2 && ids.every((id) => !occupiedTableIds.has(id));
      }),
    [mergedGroups, occupiedTableIds]
  );
  const dineInFreeMergedGroups = useMemo(
    () =>
      freeMergedGroups.filter((g) =>
        (g.tableIds || []).every((tid) => dineInTableIdSet.has((tid?._id ?? tid).toString()))
      ),
    [freeMergedGroups, dineInTableIdSet]
  );

  const rush = useMemo(() => {
    const activeOrders = tables.filter((t) => ['received', 'preparing', 'ready'].includes(t.status)).length;
    return activeOrders >= 5 || waitingCount >= 3;
  }, [tables, waitingCount]);
  const activeOrderCount = useMemo(
    () => tables.filter((t) => ['received', 'preparing', 'ready'].includes(t.status)).length,
    [tables]
  );

  const handleCreateMergedTable = (e) => {
    e.preventDefault();
    if (!restaurantId || createMergedTableIds.length < 2) return;
    setCreateMergedSaving(true);
    setError('');
    axios
      .post(`/restaurants/${restaurantId}/merged-tables`, {
        tableIds: createMergedTableIds,
        label: createMergedLabel.trim() || undefined,
      })
      .then(({ data }) => {
        setMergedGroups((prev) => [...prev, data]);
        setCreateMergedOpen(false);
        setCreateMergedTableIds([]);
        setCreateMergedLabel('');
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to create merged group'))
      .finally(() => setCreateMergedSaving(false));
  };

  const handleDeleteMergedTable = (groupId) => {
    if (!restaurantId) return;
    setDeleteMergedId(groupId);
    axios
      .delete(`/restaurants/${restaurantId}/merged-tables/${groupId}`)
      .then(() => {
        setMergedGroups((prev) => prev.filter((g) => g._id !== groupId));
      })
      .catch(() => setError('Failed to remove merged group'))
      .finally(() => setDeleteMergedId(null));
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={labels.tableMap}
        description={`${labels.tables} and their current order status. Refreshes every 20s.`}
      />
      <ChotuStrip screen="tables" />

      {error && (
        <Alert variant="error" className="mb-6" onDismiss={() => setError('')}>
          {error}
        </Alert>
      )}
      {billDoneSuccess && (
        <Alert variant="success" className="mb-6" onDismiss={() => setBillDoneSuccess('')}>
          {billDoneSuccess}
        </Alert>
      )}

      {!isCashier && tableMapTab !== 'rooms' && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium text-gray-900">Require table occupancy</p>
              <p className="text-sm text-gray-500">
                When on, customers can order only from tables marked &quot;Ordering: On&quot;. Mark a table On when you seat guests to prevent off-premises or spam orders.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-600">{requireTableOccupancy ? 'On' : 'Off'}</span>
              <button
                type="button"
                disabled={requireTableOccupancySaving}
                onClick={() => handleRequireTableOccupancyChange(!requireTableOccupancy)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${requireTableOccupancy ? 'bg-success-500' : 'bg-gray-200'}`}
                role="switch"
                aria-checked={requireTableOccupancy}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition ${requireTableOccupancy ? 'translate-x-5' : 'translate-x-1'}`}
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {showWaitlist && tableMapTab !== 'rooms' && (waitingCount > 0 || addPartyOpen) && (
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
          {suggestions && (suggestions.seatNow?.length > 0 || suggestions.seatSoon?.length > 0 || suggestions.needsMerge?.length > 0 || suggestions.overdue?.length > 0 || suggestions.lingerAlerts?.length > 0) && (
            <div className="mb-4 space-y-4">
              {suggestions.occupancyPercent != null && (
                <p className="text-sm text-gray-600">
                  Occupancy: <strong>{suggestions.occupancyPercent}%</strong>
                  {suggestions.isPeak && <span className="ml-2 text-amber-600">Peak</span>}
                </p>
              )}
              {suggestions.seatNow?.length > 0 && (
                <div className="rounded-lg border border-green-200 bg-green-50/50 p-3">
                  <p className="mb-2 text-sm font-medium text-green-800">Seat now</p>
                  <ul className="space-y-1.5 text-sm">
                    {suggestions.seatNow.map(({ entry, table, reason }) => (
                      <li key={entry._id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-gray-900">
                          {entry.guestName || '—'} ({entry.partySize}) · {entry.waitMinutes != null ? `${Math.round(entry.waitMinutes)} min wait` : ''}
                        </span>
                        <span className="text-gray-500">→</span>
                        <span className="text-green-700">{table ? `Table ${table.tableNumber}` : ''}</span>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={updateEntryId === entry._id}
                          onClick={() => {
                            if (table?._id) {
                              handleWaitlistUpdate(entry._id, 'seated', table._id);
                            }
                          }}
                        >
                          Seat
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestions.seatSoon?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                  <p className="mb-2 text-sm font-medium text-amber-800">Seat soon</p>
                  <ul className="space-y-1.5 text-sm">
                    {suggestions.seatSoon.map(({ entry, table, reason }) => (
                      <li key={entry._id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-gray-900">
                          {entry.guestName || '—'} ({entry.partySize}) · free in ~{table?.freeInMinutes ?? '?'} min
                        </span>
                        {table?._id && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={updateEntryId === entry._id}
                            onClick={() => handleWaitlistUpdate(entry._id, 'seated', table._id)}
                          >
                            Seat
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestions.needsMerge?.length > 0 && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                  <p className="mb-2 text-sm font-medium text-blue-800">Needs merge</p>
                  <ul className="space-y-1.5 text-sm">
                    {suggestions.needsMerge.map(({ entry, suggestedTables, reason }) => (
                      <li key={entry._id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-gray-900">{entry.guestName || '—'} (party of {entry.partySize})</span>
                        <span className="text-gray-600">{reason}</span>
                        {suggestedTables?.[0]?._id && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={updateEntryId === entry._id}
                            onClick={() => handleWaitlistUpdate(entry._id, 'seated', suggestedTables[0]._id)}
                          >
                            Seat at first table
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestions.overdue?.length > 0 && (
                <div className="rounded-lg border border-orange-300 bg-orange-50/50 p-3">
                  <p className="mb-2 text-sm font-medium text-orange-800">Overdue</p>
                  <ul className="space-y-1 text-sm text-orange-800">
                    {suggestions.overdue.map(({ entry, reason }) => (
                      <li key={entry._id}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestions.lingerAlerts?.length > 0 && (
                <div className="rounded-lg border border-gray-300 bg-gray-50 p-3">
                  <p className="mb-2 text-sm font-medium text-gray-700">Linger alerts</p>
                  <ul className="space-y-1 text-sm text-gray-600">
                    {suggestions.lingerAlerts.map((a) => (
                      <li key={a.table?._id || a.sessionId}>{a.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {suggestions && !(suggestions.seatNow?.length > 0 || suggestions.seatSoon?.length > 0 || suggestions.needsMerge?.length > 0 || suggestions.overdue?.length > 0) && (suggestions.waitlist?.length === 0 || !suggestions.waitlist) && (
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
                      onClick={() => setSeatEntryId(entry._id)}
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

      {seatEntryId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white shadow-xl p-4 max-h-[85vh] flex flex-col">
            <h2 className="text-lg font-semibold text-gray-900 mb-2">Select table</h2>
            <p className="text-sm text-gray-500 mb-3">Choose the table or merged group where this party will be seated.</p>
            <div className="space-y-3 overflow-y-auto flex-1 min-h-0">
              {dineInFreeMergedGroups.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Merged groups</p>
                  <ul className="space-y-1">
                    {dineInFreeMergedGroups.map((group) => {
                      const ids = group.tableIds || [];
                      const numbers = ids.map((tid) => tableIdToNumber.get((tid?._id ?? tid).toString())).filter((n) => n != null);
                      const label = numbers.length >= 2
                        ? `Table ${numbers.join(' + ')} — ${group.combinedCapacity ?? '?'} seats`
                        : (group.label || `Merged — ${group.combinedCapacity ?? '?'} seats`);
                      const firstTableId = ids[0]?._id ?? ids[0];
                      return (
                        <li key={group._id}>
                          <button
                            type="button"
                            onClick={() => {
                              handleWaitlistUpdate(seatEntryId, 'seated', firstTableId);
                              setSeatEntryId(null);
                            }}
                            className="w-full rounded-lg border border-primary-200 bg-primary-50/50 px-3 py-2 text-left text-sm font-medium text-primary-900 hover:bg-primary-100"
                          >
                            {label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Single tables</p>
                <ul className="space-y-1">
                  {[...tables]
                    .filter((t) => t.tableType !== 'room')
                    .sort((a, b) => (a.tableNumber ?? 0) - (b.tableNumber ?? 0))
                    .map((t) => {
                      const freeNow = t.status === 'free';
                      const minUntilFree = t.estimatedMinutesUntilFree != null ? t.estimatedMinutesUntilFree : 0;
                      return (
                        <li key={t.tableId?.toString?.() ?? t.tableId}>
                          <button
                            type="button"
                            onClick={() => {
                              handleWaitlistUpdate(seatEntryId, 'seated', t.tableId);
                              setSeatEntryId(null);
                            }}
                            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-left text-sm font-medium text-gray-900 hover:bg-gray-50"
                          >
                            Table {t.tableNumber}
                            {t.label ? ` — ${t.label}` : ''}
                            {t.status ? ` (${getStatusLabel(t.status)})` : ''}
                            {freeNow ? (
                              <span className="ml-1 text-green-600">· Free now</span>
                            ) : minUntilFree > 0 ? (
                              <span className="ml-1 text-gray-500">· Free in {minUntilFree} min</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="mt-3 w-full shrink-0"
              onClick={() => setSeatEntryId(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {showWaitlist && tableMapTab !== 'rooms' && !addPartyOpen && waitingCount === 0 && (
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

      {showWaitlist && tableMapTab !== 'rooms' && suggestions !== null && !(waitingCount > 0 || addPartyOpen) && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium text-gray-700">Smart waitlist</p>
          {(suggestions.occupancyPercent != null || suggestions.waitlist?.length > 0) ? (
            <div className="space-y-3 text-sm">
              {suggestions.occupancyPercent != null && (
                <p className="text-gray-600">Occupancy: <strong>{suggestions.occupancyPercent}%</strong>{suggestions.isPeak && ' (peak)'}</p>
              )}
              {(suggestions.seatNow?.length > 0 || suggestions.seatSoon?.length > 0 || suggestions.needsMerge?.length > 0 || suggestions.overdue?.length > 0 || suggestions.lingerAlerts?.length > 0) ? (
                <>
                  {suggestions.seatNow?.length > 0 && <p className="text-green-700 font-medium">Seat now: {suggestions.seatNow.length} party(ies)</p>}
                  {suggestions.seatSoon?.length > 0 && <p className="text-amber-700 font-medium">Seat soon: {suggestions.seatSoon.length} party(ies)</p>}
                  {suggestions.needsMerge?.length > 0 && <p className="text-blue-700 font-medium">Needs merge: {suggestions.needsMerge.length}</p>}
                  {suggestions.overdue?.length > 0 && <p className="text-orange-700 font-medium">Overdue: {suggestions.overdue.length}</p>}
                  {suggestions.lingerAlerts?.length > 0 && <p className="text-gray-700 font-medium">Linger alerts: {suggestions.lingerAlerts.length}</p>}
                </>
              ) : (
                <p className="text-gray-500">No actionable suggestions. Use &quot;Suggest seating&quot; after adding parties.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-500">No waitlist entries or no matching tables.</p>
          )}
        </div>
      )}

      {showWaitlist && tableMapTab !== 'rooms' && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-gray-900 mb-1">Merged table groups</h2>
          <p className="text-sm text-gray-500 mb-3">
            Merge two or more tables into one group for large parties. The group is available for seating only when <strong>all</strong> its tables are free. Each table tile below shows its merged group label when applicable.
          </p>
          <div className="space-y-3">
            {mergedGroups.length === 0 ? (
              <p className="text-sm text-gray-500">No merged groups yet. Create one to combine tables (e.g. Table 1 + Table 2) for big groups.</p>
            ) : (
              <ul className="space-y-2">
                {mergedGroups.map((group) => {
                  const ids = group.tableIds || [];
                  const numbers = ids
                    .map((tid) => {
                      const idStr = (tid?._id ?? tid)?.toString?.();
                      const t = allTables.find((tbl) => (tbl._id?.toString?.() ?? tbl._id) === idStr);
                      return t?.tableNumber;
                    })
                    .filter((n) => n != null)
                    .sort((a, b) => a - b);
                  const label = group.label || (numbers.length ? `Tables ${numbers.join(', ')}` : 'Merged group');
                  return (
                    <li
                      key={group._id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2"
                    >
                      <span className="font-medium text-gray-900">{label}</span>
                      <span className="text-sm text-gray-500">
                        {ids.length} tables · {group.combinedCapacity} seats
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={deleteMergedId === group._id}
                        onClick={() => handleDeleteMergedTable(group._id)}
                      >
                        Remove merge
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <Button size="sm" variant="secondary" onClick={() => setCreateMergedOpen(true)}>
              Create merged group
            </Button>
          </div>
        </div>
      )}

      {createMergedOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white shadow-xl p-4">
            <h2 className="text-lg font-semibold text-gray-900 mb-3">Merge tables</h2>
            <p className="text-sm text-gray-500 mb-3">Select at least 2 tables to treat as one group for seating (e.g. for large parties).</p>
            <form onSubmit={handleCreateMergedTable} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Tables</label>
                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto border border-gray-200 rounded-lg p-2">
                  {allTables.map((t) => {
                    const id = t._id?.toString?.() ?? t._id;
                    const selected = createMergedTableIds.includes(id);
                    return (
                      <label key={id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCreateMergedTableIds((prev) => [...prev, id]);
                            } else {
                              setCreateMergedTableIds((prev) => prev.filter((x) => x !== id));
                            }
                          }}
                          className="rounded border-gray-300"
                        />
                        <span className="text-sm">Table {t.tableNumber}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <Input
                label="Label (optional)"
                placeholder="e.g. Large booth"
                value={createMergedLabel}
                onChange={(e) => setCreateMergedLabel(e.target.value)}
              />
              <div className="flex gap-2 justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setCreateMergedOpen(false);
                    setCreateMergedTableIds([]);
                    setCreateMergedLabel('');
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={createMergedSaving} disabled={createMergedTableIds.length < 2}>
                  Create merged group
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {billManageTable && restaurantId && (
        <BillManagementModal
          restaurantId={restaurantId}
          table={billManageTable}
          onClose={() => setBillManageTable(null)}
          onRefresh={fetchTables}
        />
      )}

      {billDonePromptTableId && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !billDoneFlow) closeBillDonePrompt();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bill-done-dialog-title"
            className="w-full max-w-md rounded-xl bg-white shadow-xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="bill-done-dialog-title" className="text-lg font-semibold text-gray-900 mb-1">
              Bill done — {billDonePromptTable ? tableDisplayName(billDonePromptTable) : 'Table'}
            </h2>
            <p className="text-sm text-gray-600 mb-4">
              Print the bill to your configured printer (silent via the print-agent app, Web Bluetooth, or system print
              dialog), then close the spot — or close without printing.
            </p>
            {!billDoneShowInvoicePrint && (
              <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
                <strong>Print bill</strong> needs the <strong>Invoice / PDF</strong> feature on your plan. You can still{' '}
                <strong>Mark done only</strong> below, or upgrade billing so printing is available.
              </p>
            )}
            {billDoneShowInvoicePrint && !billDonePrinterReady && (
              <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
                Bill printer isn&apos;t configured.{' '}
                <Link to="/settings" className="font-medium text-primary-600 underline hover:no-underline">
                  Set printer in Settings
                </Link>{' '}
                — choose <strong>Agent</strong> (recommended), <strong>Web Bluetooth</strong>, or <strong>Browser print</strong>.
              </p>
            )}
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                className="w-full justify-center"
                onClick={printBillThenMarkDone}
                loading={billDoneFlow === 'print'}
                disabled={!!billDoneFlow || !billDoneShowInvoicePrint || !billDonePrinterReady}
                title={
                  !billDoneShowInvoicePrint
                    ? 'Invoice / PDF feature required to print bills'
                    : !billDonePrinterReady
                      ? 'Set printer in Settings (Agent, Web Bluetooth, or Browser print)'
                      : undefined
                }
              >
                Print bill &amp; mark done
              </Button>
              <Button
                variant="secondary"
                className="w-full justify-center"
                onClick={markBillDoneOnly}
                loading={billDoneFlow === 'mark'}
                disabled={!!billDoneFlow}
              >
                Mark done only
              </Button>
              <Button variant="ghost" className="w-full justify-center" onClick={closeBillDonePrompt} disabled={!!billDoneFlow}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {rush && !loading && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
          Rush — {activeOrderCount} active orders, {waitingCount} waiting
        </div>
      )}

      {showRoomTab && !loading && tables.length > 0 && (
        <div className="mb-4 flex gap-2">
          <button
            type="button"
            onClick={() => setTableMapTab('dine_in')}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${tableMapTab === 'dine_in' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          >
            Dine-in
          </button>
          <button
            type="button"
            onClick={() => setTableMapTab('rooms')}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${tableMapTab === 'rooms' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          >
            Rooms
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="h-[100px] w-full rounded-xl" />
          ))}
        </div>
      ) : displayedTables.length === 0 ? (
        <EmptyState
          icon={<IconTable />}
          title={tableMapTab === 'rooms' ? 'No rooms yet' : 'No tables yet'}
          description={tableMapTab === 'rooms' ? 'Add rooms in Rooms to enable room service.' : 'Add tables in Setup to see them here.'}
        />
      ) : (
        <>
          {displayedTables.some((t) => t.billRequested) && (
            <div className="sticky top-0 z-10 -mx-4 mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 shadow-sm sm:mx-0">
              <span className="text-sm font-semibold text-amber-900">
                Bill requested: {displayedTables.filter((t) => t.billRequested).map(tableDisplayName).join(', ')}
              </span>
              {displayedTables
                .filter((t) => t.billRequested && t.billRequestedAt)
                .map((t) => {
                  const waitMin = billWaitingMinutes(t.billRequestedAt);
                  if (waitMin == null || waitMin < BILL_WAITING_THRESHOLD_MIN) return null;
                  return (
                    <span key={t.tableId} className="text-xs text-amber-800">
                      {tableDisplayName(t)} waiting {waitMin} min
                    </span>
                  );
                })
                .filter(Boolean)}
            </div>
          )}
          {displayedTables.some((t) => t.billRequested) && (
            <div className="mb-6">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-amber-700">
                Asked for bill
              </h2>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                {displayedTables
                  .filter((t) => t.billRequested)
                  .map((t) => (
                    <TableTile
                      key={t.tableId}
                      table={t}
                      labels={labels}
                      isCafe={isCafe}
                      onTakeOrder={!isCashier ? (id) => navigate(`/take-order?tableId=${id}`) : undefined}
                      onBillDone={!isCashier ? openBillDonePrompt : undefined}
                    onClearTable={!isCashier ? handleClearTable : undefined}
                      billDoneLoading={billDoneTableId === (t.tableId?.toString?.() ?? t.tableId)}
                      mergedGroupLabel={tableToMergedLabel.get(t.tableId?.toString?.() ?? t.tableId)}
                      showOccupiedToggle={requireTableOccupancy && !isCashier}
                      onToggleOccupied={handleToggleTableOccupied}
                      occupancyToggling={occupancyTogglingId === (t.tableId?.toString?.() ?? t.tableId)}
                      canManageBill={canManageBill}
                      onManageBill={canManageBill ? openManageBill : undefined}
                    />
                  ))}
              </div>
            </div>
          )}
          <div>
            {displayedTables.some((t) => t.billRequested) && (
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
                {tableMapTab === 'rooms' ? 'All rooms' : `All ${(labels?.tables ?? 'tables').toLowerCase()}`}
              </h2>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {[...displayedTables]
                .sort((a, b) => (b.billRequested ? 1 : 0) - (a.billRequested ? 1 : 0))
                .map((t) => (
                  <TableTile
                    key={t.tableId}
                    table={t}
                    labels={labels}
                    isCafe={isCafe}
                    onTakeOrder={!isCashier ? (id) => navigate(`/take-order?tableId=${id}`) : undefined}
                    onBillDone={!isCashier ? openBillDonePrompt : undefined}
                    onClearTable={!isCashier ? handleClearTable : undefined}
                    billDoneLoading={billDoneTableId === (t.tableId?.toString?.() ?? t.tableId)}
                    mergedGroupLabel={tableToMergedLabel.get(t.tableId?.toString?.() ?? t.tableId)}
                    showOccupiedToggle={requireTableOccupancy && !isCashier}
                    onToggleOccupied={handleToggleTableOccupied}
                    occupancyToggling={occupancyTogglingId === (t.tableId?.toString?.() ?? t.tableId)}
                    canManageBill={canManageBill}
                    onManageBill={canManageBill ? openManageBill : undefined}
                  />
                ))}
            </div>
          </div>
        </>
      )}
      <AudioUnlockBanner />
      <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
    </div>
  );
}
