import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import { IconTable } from '../../components/icons/index.jsx';
import BillManagementModal from '../../components/owner/BillManagementModal.jsx';

const BILL_REQUESTS_POLL_MS = 20000;

export default function TablesPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const isCashier = user?.role === 'cashier';
  const showMergedTables = !isCashier && restaurant && hasPlanFeature(restaurant, 'waitlist');
  const [tables, setTables] = useState([]);
  const [mergedTables, setMergedTables] = useState([]);
  const [mergedTablesLoading, setMergedTablesLoading] = useState(false);
  const [createMergedOpen, setCreateMergedOpen] = useState(false);
  const [createMergedTableIds, setCreateMergedTableIds] = useState([]);
  const [createMergedLabel, setCreateMergedLabel] = useState('');
  const [createMergedSaving, setCreateMergedSaving] = useState(false);
  const [deleteMergedId, setDeleteMergedId] = useState(null);
  const [billRequests, setBillRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editLabel, setEditLabel] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [printingAll, setPrintingAll] = useState(false);
  const [printingId, setPrintingId] = useState(null);
  const [billData, setBillData] = useState(null);
  const [billLoading, setBillLoading] = useState(false);
  const [invoiceLoadingId, setInvoiceLoadingId] = useState(null);
  const [emailInvoiceTable, setEmailInvoiceTable] = useState(null);
  const [emailInvoiceEmail, setEmailInvoiceEmail] = useState('');
  const [emailInvoiceLoading, setEmailInvoiceLoading] = useState(false);
  const [emailInvoiceError, setEmailInvoiceError] = useState('');
  const [thermalPrintLoadingId, setThermalPrintLoadingId] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [closeSessionLoadingId, setCloseSessionLoadingId] = useState(null);
  const [billEditorTable, setBillEditorTable] = useState(null);

  const fetchTables = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/tables`)
      .then(({ data }) => setTables(data))
      .catch(() => setError('Failed to load tables'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const fetchBillRequests = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/bill-requests`)
      .then(({ data }) => setBillRequests(data.requests || []))
      .catch(() => setBillRequests([]));
  }, [restaurantId]);

  const fetchMergedTables = useCallback(() => {
    if (!restaurantId || !showMergedTables) return;
    setMergedTablesLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/merged-tables`)
      .then(({ data }) => setMergedTables(Array.isArray(data) ? data : []))
      .catch(() => setMergedTables([]))
      .finally(() => setMergedTablesLoading(false));
  }, [restaurantId, showMergedTables]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  useEffect(() => {
    if (showMergedTables) fetchMergedTables();
  }, [showMergedTables, fetchMergedTables]);

  useEffect(() => {
    fetchBillRequests();
    const id = setInterval(fetchBillRequests, BILL_REQUESTS_POLL_MS);
    return () => clearInterval(id);
  }, [fetchBillRequests]);

  const handleSaveTable = (table) => {
    if (!restaurantId) return;
    setSavingId(table._id);
    axios
      .patch(`/restaurants/${restaurantId}/tables/${table._id}`, {
        label: editLabel.trim() || undefined,
        isAc: table.isAc,
        capacity: table.capacity,
      })
      .then(({ data }) => {
        setTables((prev) => prev.map((t) => (t._id === data._id ? data : t)));
        setEditingId(null);
      })
      .catch(() => setError('Failed to update table'))
      .finally(() => setSavingId(null));
  };

  const handleCapacityChange = (table, newCapacity) => {
    if (!restaurantId) return;
    const cap = Math.max(1, Math.min(99, Number(newCapacity) || 4));
    setSavingId(table._id);
    axios
      .patch(`/restaurants/${restaurantId}/tables/${table._id}`, { capacity: cap })
      .then(({ data }) => {
        setTables((prev) => prev.map((t) => (t._id === data._id ? data : t)));
      })
      .catch(() => setError('Failed to update table'))
      .finally(() => setSavingId(null));
  };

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
        setMergedTables((prev) => [...prev, data]);
        setCreateMergedOpen(false);
        setCreateMergedTableIds([]);
        setCreateMergedLabel('');
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to create merged table'))
      .finally(() => setCreateMergedSaving(false));
  };

  const handleDeleteMergedTable = (groupId) => {
    if (!restaurantId) return;
    setDeleteMergedId(groupId);
    axios
      .delete(`/restaurants/${restaurantId}/merged-tables/${groupId}`)
      .then(() => {
        setMergedTables((prev) => prev.filter((g) => g._id !== groupId));
      })
      .catch(() => setError('Failed to delete merged table'))
      .finally(() => setDeleteMergedId(null));
  };

  const handleToggleAc = (table) => {
    if (!restaurantId) return;
    setSavingId(table._id);
    const nextAc = !table.isAc;
    axios
      .patch(`/restaurants/${restaurantId}/tables/${table._id}`, { isAc: nextAc })
      .then(({ data }) => {
        setTables((prev) => prev.map((t) => (t._id === data._id ? data : t)));
      })
      .catch(() => setError('Failed to update table'))
      .finally(() => setSavingId(null));
  };

  const handlePrintSingleQr = (table) => {
    if (!restaurantId) return;
    setPrintingId(table._id);
    axios
      .get(`/restaurants/${restaurantId}/tables/${table._id}/qr-pdf`, { responseType: 'blob' })
      .then(({ data }) => {
        const blob = new Blob([data], { type: 'application/pdf' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `table-${table.tableNumber}-qr.pdf`;
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch(() => setError('Failed to download QR PDF'))
      .finally(() => setPrintingId(null));
  };

  const openBill = (table) => {
    if (!restaurantId) return;
    if (canManageBill) {
      setBillEditorTable(table);
      return;
    }
    setBillLoading(true);
    setBillData(null);
    axios
      .get(`/restaurants/${restaurantId}/tables/${table._id}/bill`)
      .then(({ data }) => setBillData(data))
      .catch(() => setError('Failed to load bill'))
      .finally(() => setBillLoading(false));
  };

  const handleCloseSession = (table) => {
    if (!restaurantId) return;
    setCloseSessionLoadingId(table._id);
    axios
      .post(`/restaurants/${restaurantId}/tables/${table._id}/close-session`)
      .then(() => {
        setSuccessMessage('Session closed; table is free.');
        setTimeout(() => setSuccessMessage(''), 4000);
        setBillData(null);
        fetchBillRequests();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to close session'))
      .finally(() => setCloseSessionLoadingId(null));
  };

  const handlePrintInvoice = (table) => {
    if (!restaurantId) return;
    setInvoiceLoadingId(table._id);
    axios
      .get(`/restaurants/${restaurantId}/tables/${table._id}/invoice-pdf`, { responseType: 'blob' })
      .then(({ data }) => {
        const blob = new Blob([data], { type: 'application/pdf' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `invoice-table-${table.tableNumber}.pdf`;
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch(() => setError('Failed to download invoice'))
      .finally(() => setInvoiceLoadingId(null));
  };

  const handleEmailInvoice = (table) => {
    setEmailInvoiceTable(table);
    setEmailInvoiceEmail('');
    setEmailInvoiceError('');
  };

  const submitEmailInvoice = (e) => {
    e.preventDefault();
    if (!restaurantId || !emailInvoiceTable) return;
    const email = emailInvoiceEmail.trim();
    if (!email) {
      setEmailInvoiceError('Enter customer email');
      return;
    }
    setEmailInvoiceLoading(true);
    setEmailInvoiceError('');
    axios
      .post(`/restaurants/${restaurantId}/tables/${emailInvoiceTable._id}/invoice-email`, {
        customerEmail: email,
      })
      .then(() => {
        setEmailInvoiceTable(null);
        setEmailInvoiceEmail('');
      })
      .catch((err) => {
        setEmailInvoiceError(err.response?.data?.error || 'Failed to send email');
      })
      .finally(() => setEmailInvoiceLoading(false));
  };

  const handlePrintToThermal = (table) => {
    if (!restaurantId) return;
    setThermalPrintLoadingId(table._id);
    setError('');
    axios
      .post(`/restaurants/${restaurantId}/tables/${table._id}/print-invoice`)
      .then(() => {
        setSuccessMessage('Invoice sent to printer');
        setTimeout(() => setSuccessMessage(''), 4000);
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to print'))
      .finally(() => setThermalPrintLoadingId(null));
  };

  const handlePrintAllQrs = () => {
    if (!restaurantId) return;
    setPrintingAll(true);
    axios
      .get(`/restaurants/${restaurantId}/tables/qr-pdf`, { responseType: 'blob' })
      .then(({ data }) => {
        const blob = new Blob([data], { type: 'application/pdf' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'tableos-all-tables-qr.pdf';
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch(() => setError('Failed to download QR PDF'))
      .finally(() => setPrintingAll(false));
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Tables"
        description={isCashier ? 'View bills and close sessions.' : 'Manage table labels, AC/Non-AC, and print QR codes for each table or all at once.'}
        actions={
          <>
            <Button variant="ghost" as={Link} to="/table-map">
              View live table map
            </Button>
            {!isCashier && (
              <>
                <Button variant="secondary" as={Link} to="/onboarding">
                  Add tables
                </Button>
                <Button
                  variant="primary"
                  loading={printingAll}
                  disabled={tables.length === 0}
                  onClick={handlePrintAllQrs}
                >
                  Print all QRs
                </Button>
              </>
            )}
          </>
        }
      />

      {error && (
        <Alert variant="error" onDismiss={() => setError('')} className="mb-4">
          {error}
        </Alert>
      )}
      {successMessage && (
        <Alert variant="success" onDismiss={() => setSuccessMessage('')} className="mb-4">
          {successMessage}
        </Alert>
      )}

      {loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : tables.length === 0 ? (
        <EmptyState
          icon={<IconTable className="h-12 w-12 text-gray-400" />}
          title="No tables yet"
          description={isCashier ? 'No tables in this restaurant. Contact the owner or manager.' : 'Add tables in Setup to get started. You can then print QR codes and manage labels here.'}
          action={!isCashier ? (
            <Button as={Link} to="/onboarding">
              Go to Setup
            </Button>
          ) : undefined}
        />
      ) : (
        <>
          {(() => {
            const billRequestTableIds = new Set(
              billRequests.map((r) => String(r.tableId?._id ?? r.tableId)).filter(Boolean)
            );
            const tablesAskingForBill = tables.filter((t) => billRequestTableIds.has(String(t._id)));
            return (
              <>
                {tablesAskingForBill.length > 0 && (
                  <div className="mb-6">
                    <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-amber-700">
                      Asked for bill
                    </h2>
                    <ul className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 shadow-sm ring-1 ring-amber-200">
                      {tablesAskingForBill.map((table) => (
                        <li
                          key={table._id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3 ring-1 ring-amber-300"
                        >
                          <span className="font-semibold text-gray-900">
                            Table {table.tableNumber}
                            {table.label ? ` — ${table.label}` : ''}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openBill(table)}
                            >
                              View bill
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              loading={closeSessionLoadingId === table._id}
                              onClick={() => handleCloseSession(table)}
                            >
                              Close session
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
                  All tables
                </h2>
                <ul className="space-y-3">
                  {tables.map((table) => {
                    const isBillRequested = billRequestTableIds.has(String(table._id));
                    return (
                      <li
                        key={table._id}
                        className={`flex flex-wrap items-center gap-4 rounded-xl border p-4 shadow-card ${
                          isBillRequested
                            ? 'border-2 border-amber-400 border-l-4 border-l-amber-500 bg-amber-50 ring-1 ring-amber-200'
                            : 'border border-gray-200 bg-white'
                        }`}
                      >
              <div className="flex items-center gap-3">
                <span className="text-lg font-semibold text-gray-900">Table {table.tableNumber}</span>
                {table.label && (
                  <span className="text-gray-600">{table.label}</span>
                )}
                <span className="text-sm text-gray-500">({table.capacity ?? 4} seats)</span>
                {isBillRequested && (
                  <Badge variant="warning" className="shrink-0">Asked for bill</Badge>
                )}
                {!isCashier && editingId === table._id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      placeholder="Label (optional)"
                      className="w-40"
                    />
                    <Button
                      size="sm"
                      loading={savingId === table._id}
                      onClick={() => handleSaveTable(table)}
                    >
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setEditingId(null); setEditLabel(''); }}>
                      Cancel
                    </Button>
                  </div>
                ) : !isCashier ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(table._id);
                        setEditLabel(table.label || '');
                      }}
                      disabled={savingId === table._id}
                    >
                      Edit label
                    </Button>
                  </>
                ) : null}
              </div>
              {!isCashier && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-500">Seats</span>
                    <select
                      value={table.capacity ?? 4}
                      onChange={(e) => handleCapacityChange(table, e.target.value)}
                      disabled={savingId === table._id}
                      className="rounded border border-gray-300 px-2 py-1 text-sm"
                      aria-label="Table capacity"
                    >
                      {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-500">AC</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={table.isAc}
                      disabled={savingId === table._id}
                      onClick={() => handleToggleAc(table)}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-50 ${
                        table.isAc ? 'bg-primary-600' : 'bg-gray-200'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition ${
                          table.isAc ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                    <span className="text-sm text-gray-500">{table.isAc ? 'Yes' : 'No'}</span>
                  </div>
                </>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  loading={closeSessionLoadingId === table._id}
                  onClick={() => handleCloseSession(table)}
                >
                  Close session
                </Button>
                {!isCashier && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => navigate(`/take-order?tableId=${table._id}`)}
                  >
                    Take order
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => openBill(table)}>
                  View bill
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleEmailInvoice(table)}
                >
                  Email invoice
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={thermalPrintLoadingId === table._id}
                  onClick={() => handlePrintToThermal(table)}
                >
                  Print (thermal)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={invoiceLoadingId === table._id}
                  onClick={() => handlePrintInvoice(table)}
                >
                  Download PDF
                </Button>
                {!isCashier && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={printingId === table._id}
                    onClick={() => handlePrintSingleQr(table)}
                  >
                    Print QR
                  </Button>
                )}
              </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            );
          })()}
        </>
      )}

      {showMergedTables && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold text-gray-900 mb-3">Merged tables</h2>
          <p className="text-sm text-gray-500 mb-3">
            Merge two or more tables into one group for large parties. A merged group is available for seating only when all its tables are free.
          </p>
          {mergedTablesLoading ? (
            <div className="rounded-xl border border-gray-200 bg-white p-4 text-gray-500">Loading…</div>
          ) : (
            <div className="space-y-3">
              {mergedTables.length === 0 ? (
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-gray-500 text-sm">
                  No merged groups. Add one to combine tables for large parties.
                </div>
              ) : (
                mergedTables.map((group) => {
                  const ids = group.tableIds || [];
                  const numbers = ids
                    .map((tid) => tables.find((t) => (t._id?.toString?.() ?? t._id) === (tid?.toString?.() ?? tid)))
                    .filter(Boolean)
                    .map((t) => t.tableNumber)
                    .sort((a, b) => a - b);
                  return (
                  <div
                    key={group._id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4"
                  >
                    <div>
                      <span className="font-medium text-gray-900">
                        {group.label || (numbers.length ? `Tables ${numbers.join(', ')}` : 'Merged group')}
                      </span>
                      <span className="ml-2 text-sm text-gray-500">
                        {ids.length} tables, {group.combinedCapacity} seats
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={deleteMergedId === group._id}
                      onClick={() => handleDeleteMergedTable(group._id)}
                    >
                      Remove merge
                    </Button>
                  </div>
                  );
                })
              )}
              <Button size="sm" variant="secondary" onClick={() => setCreateMergedOpen(true)}>
                Add merged table group
              </Button>
            </div>
          )}
        </div>
      )}

      {createMergedOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white shadow-xl p-4">
            <h2 className="text-lg font-semibold text-gray-900 mb-3">Merge tables</h2>
            <form onSubmit={handleCreateMergedTable} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Select at least 2 tables</label>
                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto border border-gray-200 rounded-lg p-2">
                  {tables.map((t) => {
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
                <Button type="button" variant="ghost" onClick={() => { setCreateMergedOpen(false); setCreateMergedTableIds([]); setCreateMergedLabel(''); }}>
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

      {billEditorTable && restaurantId && (
        <BillManagementModal
          restaurantId={restaurantId}
          table={billEditorTable}
          onClose={() => setBillEditorTable(null)}
          onRefresh={() => {
            fetchTables();
            fetchBillRequests();
          }}
        />
      )}

      {/* Bill modal (cashier / read-only) */}
      {(billData !== null || billLoading) && !canManageBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="border-b border-gray-200 px-4 py-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-gray-900">
                {billLoading ? 'Loading…' : `Table ${billData?.tableNumber ?? ''} — Bill`}
              </h2>
              <button
                type="button"
                onClick={() => { setBillData(null); setBillLoading(false); }}
                className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <div className="overflow-y-auto max-h-[calc(90vh-120px)] p-4">
              {billLoading && (
                <div className="py-8 text-center text-gray-500">Loading bill…</div>
              )}
              {!billLoading && billData && (
                <>
                  {billData.noSession || (billData.orders.length === 0 && billData.noSession) ? (
                    <p className="text-gray-500">
                      No active session for this table. Orders will appear here once the guest places an order; close session after billing to start fresh.
                    </p>
                  ) : billData.orders.length === 0 ? (
                    <p className="text-gray-500">No orders in this session.</p>
                  ) : (
                    <>
                      {billData.orders.map((order) => (
                        <div key={order._id} className="mb-4 rounded-lg border border-gray-100 bg-gray-50 p-3">
                          <div className="flex justify-between text-sm font-medium text-gray-700">
                            <span>Order #{order.orderNumber}</span>
                            <span>
                              {order.createdAt
                                ? new Date(order.createdAt).toLocaleString(undefined, {
                                    dateStyle: 'short',
                                    timeStyle: 'short',
                                  })
                                : ''}
                            </span>
                          </div>
                          <ul className="mt-2 space-y-1 text-sm text-gray-600">
                            {(order.items || []).map((item, idx) => (
                              <li
                                key={idx}
                                className={`flex justify-between ${item.billAdjustment?.voided ? 'line-through opacity-60' : ''}`}
                              >
                                <span>
                                  {item.name} × {item.quantity}
                                  {item.billAdjustment?.voided ? ' (void)' : ''}
                                </span>
                                <span>
                                  ₹
                                  {item.billAdjustment?.voided
                                    ? '0.00'
                                    : ((item.price || 0) * (item.quantity || 0)).toFixed(2)}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2 border-t border-gray-200 pt-2 text-right font-medium text-gray-900">
                            Order total: ₹{(order.total ?? 0).toFixed(2)}
                          </div>
                        </div>
                      ))}
                      <div className="mt-4 border-t-2 border-gray-200 pt-3 space-y-1 text-right text-sm">
                        {billData.billBreakdown && (
                          <>
                            <p className="text-gray-600">
                              Items subtotal: ₹{(billData.billBreakdown.rawSubtotal ?? 0).toFixed(2)}
                            </p>
                            {(billData.billBreakdown.offerDiscountTotal ?? 0) > 0 && (
                              <p className="text-emerald-700">
                                Offer discount: -₹{(billData.billBreakdown.offerDiscountTotal ?? 0).toFixed(2)}
                              </p>
                            )}
                            {(billData.billBreakdown.manualDiscountAmount ?? 0) > 0 && (
                              <p className="text-gray-700">
                                Manager discount: -₹{(billData.billBreakdown.manualDiscountAmount ?? 0).toFixed(2)}
                              </p>
                            )}
                          </>
                        )}
                        {billData.gstBreakdown ? (
                          <>
                            <p className="text-gray-600">
                              Taxable: ₹{(billData.gstBreakdown.taxableValue ?? 0).toFixed(2)}
                            </p>
                            <p className="text-gray-600">
                              CGST @ {(billData.gstBreakdown.cgstPercent ?? 0).toFixed(1)}%: ₹{(billData.gstBreakdown.cgstAmount ?? 0).toFixed(2)}
                            </p>
                            <p className="text-gray-600">
                              SGST @ {(billData.gstBreakdown.sgstPercent ?? 0).toFixed(1)}%: ₹{(billData.gstBreakdown.sgstAmount ?? 0).toFixed(2)}
                            </p>
                            <p className="text-lg font-semibold text-gray-900">
                              Grand total: ₹{(billData.gstBreakdown.grandTotal ?? 0).toFixed(2)}
                            </p>
                          </>
                        ) : (
                          <p className="text-lg font-semibold text-gray-900">
                            Grand total: ₹{(billData.totalSum ?? 0).toFixed(2)}
                          </p>
                        )}
                      </div>
                      <div className="mt-4 pt-3 border-t border-gray-200">
                        <Button
                          variant="primary"
                          loading={closeSessionLoadingId === billData.tableId}
                          onClick={() => handleCloseSession({ _id: billData.tableId })}
                        >
                          Close session (mark bill paid)
                        </Button>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Email invoice modal */}
      {emailInvoiceTable && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white shadow-xl p-4">
            <h2 className="text-lg font-semibold text-gray-900 mb-2">
              Email invoice — Table {emailInvoiceTable.tableNumber}
            </h2>
            <p className="text-sm text-gray-500 mb-4">
              Send the invoice PDF to the customer&apos;s email.
            </p>
            <form onSubmit={submitEmailInvoice} className="space-y-3">
              <Input
                type="email"
                label="Customer email"
                value={emailInvoiceEmail}
                onChange={(e) => setEmailInvoiceEmail(e.target.value)}
                placeholder="customer@example.com"
                required
              />
              {emailInvoiceError && (
                <p className="text-sm text-red-600">{emailInvoiceError}</p>
              )}
              <div className="flex gap-2 justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEmailInvoiceTable(null);
                    setEmailInvoiceEmail('');
                    setEmailInvoiceError('');
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={emailInvoiceLoading}>
                  Send invoice
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
