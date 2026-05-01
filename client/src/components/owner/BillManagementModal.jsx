import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { isBluetoothSupported, printEscPosViaBluetooth } from '../../services/bluetoothPrinter.js';
import { isWebUsbSupported, printEscPosViaUsb } from '../../services/webUsbPrinter.js';
import { printInvoiceViaBrowser } from '../../services/browserPrinter.js';
import Button from '../ui/Button.jsx';
import Input from '../ui/Input.jsx';
import Alert from '../ui/Alert.jsx';
import KotReprintMenu from './KotReprintMenu.jsx';

const DISCOUNT_REASONS = [
  { value: 'complaint', label: 'Customer complaint' },
  { value: 'regular_customer', label: 'Regular customer' },
  { value: 'staff_error', label: 'Staff error' },
  { value: 'festival', label: 'Festival / occasion' },
  { value: 'manager_discretion', label: 'Manager discretion' },
  { value: 'other', label: 'Other' },
];

const ITEM_REASONS = [
  { value: 'cancelled', label: 'Item cancelled' },
  { value: 'wrong_qty', label: 'Wrong quantity' },
  { value: 'wrong_price', label: 'Wrong price' },
  { value: 'customer_complaint', label: 'Customer complaint' },
  { value: 'other', label: 'Other' },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'online', label: 'Online' },
];

function lineTotal(item) {
  if (item?.billAdjustment?.voided) return 0;
  return (Number(item.price) || 0) * (Number(item.quantity) || 0);
}

export default function BillManagementModal({ restaurantId, table, onClose, onRefresh }) {
  const restaurant = useRestaurant();
  const printerType = restaurant?.settings?.printerType || 'none';
  const tableId = table?._id;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [bill, setBill] = useState(null);

  const [discountType, setDiscountType] = useState('fixed');
  const [discountValue, setDiscountValue] = useState('');
  const [discountReason, setDiscountReason] = useState('manager_discretion');
  const [discountNote, setDiscountNote] = useState('');
  const [replaceOffer, setReplaceOffer] = useState(false);
  const [discountSaving, setDiscountSaving] = useState(false);

  const [editKey, setEditKey] = useState(null);
  const [editQty, setEditQty] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [itemReason, setItemReason] = useState('wrong_qty');
  const [itemNote, setItemNote] = useState('');
  const [itemSaving, setItemSaving] = useState(false);

  const [printLoading, setPrintLoading] = useState(false);
  const [billDoneLoading, setBillDoneLoading] = useState(false);
  /** Default: one payment method for the full bill. Split mode adds rows with amounts. */
  const [singlePaymentMethod, setSinglePaymentMethod] = useState('cash');
  const [splitPaymentMode, setSplitPaymentMode] = useState(false);
  const splitPaymentModeRef = useRef(false);
  const [paymentSplits, setPaymentSplits] = useState([{ method: 'cash', amount: '0' }]);

  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestSaving, setGuestSaving] = useState(false);

  const [downloadBillLoading, setDownloadBillLoading] = useState(false);
  const [downloadInvoiceLoading, setDownloadInvoiceLoading] = useState(false);

  const fetchBill = useCallback(() => {
    if (!restaurantId || !tableId) return;
    setLoading(true);
    setError('');
    axios
      .get(`/restaurants/${restaurantId}/tables/${tableId}/bill`)
      .then(({ data }) => {
        setBill(data);
        const gt = Number(data.grandTotal ?? data.gstBreakdown?.grandTotal ?? 0);
        setPaymentSplits((prev) => {
          if (!splitPaymentModeRef.current) return prev;
          if (prev.length === 1) {
            return [{ ...prev[0], amount: gt.toFixed(2) }];
          }
          return prev;
        });
        if (!data.customerName && !data.customerPhone && data.orderCustomerHint) {
          setGuestName(data.orderCustomerHint.customerName || '');
          setGuestPhone(data.orderCustomerHint.customerPhone || '');
        } else {
          setGuestName(data.customerName || '');
          setGuestPhone(data.customerPhone || '');
        }
        const md = data.manualDiscount;
        if (md) {
          setDiscountType(md.discountType === 'percentage' ? 'percentage' : 'fixed');
          setDiscountValue(String(md.value ?? ''));
          setDiscountReason(md.reason || 'manager_discretion');
          setDiscountNote(md.reasonNote || '');
          setReplaceOffer(!!md.replacedOffer);
        } else {
          setDiscountType('fixed');
          setDiscountValue('');
          setDiscountReason('manager_discretion');
          setDiscountNote('');
          setReplaceOffer(false);
        }
      })
      .catch(() => setError('Failed to load bill'))
      .finally(() => setLoading(false));
  }, [restaurantId, tableId]);

  useEffect(() => {
    fetchBill();
  }, [fetchBill]);

  useEffect(() => {
    splitPaymentModeRef.current = splitPaymentMode;
  }, [splitPaymentMode]);

  useEffect(() => {
    setSplitPaymentMode(false);
    setSinglePaymentMethod('cash');
    setPaymentSplits([{ method: 'cash', amount: '0' }]);
  }, [tableId]);

  const applyDiscount = (e) => {
    e.preventDefault();
    if (!restaurantId || !tableId) return;
    const value = parseFloat(discountValue, 10);
    if (!Number.isFinite(value) || value < 0) {
      setError('Enter a valid discount value');
      return;
    }
    if (discountReason === 'other' && !discountNote.trim()) {
      setError('Note required when reason is Other');
      return;
    }
    setDiscountSaving(true);
    setError('');
    axios
      .post(`/restaurants/${restaurantId}/tables/${tableId}/manual-discount`, {
        type: discountType,
        value,
        reason: discountReason,
        reasonNote: discountNote.trim() || undefined,
        replaceOffer,
      })
      .then(() => {
        setSuccess('Discount saved');
        setTimeout(() => setSuccess(''), 3000);
        fetchBill();
        onRefresh?.();
      })
      .catch((err) => {
        const d = err.response?.data;
        if (err.response?.status === 409 && d?.code === 'OFFER_DISCOUNT_PRESENT') {
          setError(
            `This session has offer discounts (₹${Number(d.offerDiscountTotal).toFixed(2)}). Check "Replace offer discounts" and save again, or remove offers first.`
          );
        } else {
          setError(d?.error || 'Failed to save discount');
        }
      })
      .finally(() => setDiscountSaving(false));
  };

  const clearDiscount = () => {
    if (!restaurantId || !tableId) return;
    setDiscountSaving(true);
    setError('');
    axios
      .delete(`/restaurants/${restaurantId}/tables/${tableId}/manual-discount`)
      .then(() => {
        setSuccess('Discount removed');
        setTimeout(() => setSuccess(''), 3000);
        fetchBill();
        onRefresh?.();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to remove discount'))
      .finally(() => setDiscountSaving(false));
  };

  const saveGuest = (e) => {
    e?.preventDefault?.();
    if (!restaurantId || !tableId) return;
    setGuestSaving(true);
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/tables/${tableId}/session-guest`, {
        customerName: guestName.trim(),
        customerPhone: guestPhone.trim(),
      })
      .then(() => {
        setSuccess('Customer details saved');
        setTimeout(() => setSuccess(''), 2500);
        fetchBill();
        onRefresh?.();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to save customer'))
      .finally(() => setGuestSaving(false));
  };

  const saveItemPatch = (orderId, itemIndex, action, extra = {}, opts = {}) => {
    if (!restaurantId || !tableId) return;
    const reason = opts.reason ?? itemReason;
    const note = opts.note ?? itemNote;
    if (reason === 'other' && !String(note || '').trim()) {
      setError('Note required when reason is Other');
      return;
    }
    setItemSaving(true);
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/tables/${tableId}/bill-items`, {
        orderId,
        itemIndex,
        action,
        reason,
        reasonNote: String(note || '').trim() || undefined,
        ...extra,
      })
      .then(() => {
        setEditKey(null);
        setItemNote('');
        setSuccess('Bill updated');
        setTimeout(() => setSuccess(''), 2500);
        fetchBill();
        onRefresh?.();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to update item'))
      .finally(() => setItemSaving(false));
  };

  const bd = bill?.billBreakdown;
  const offerOnSession = (bd?.offerDiscountTotal ?? 0) > 0 && !bill?.manualDiscount?.replacedOffer;
  const grandTotalNum = Number(bill?.grandTotal ?? bill?.gstBreakdown?.grandTotal ?? 0);
  const allocatedSplits = paymentSplits.reduce((s, r) => s + (parseFloat(r.amount, 10) || 0), 0);
  const splitsMatchTotal =
    !splitPaymentMode ||
    Math.abs(allocatedSplits - grandTotalNum) <= 0.021 ||
    (grandTotalNum < 0.02 && allocatedSplits < 0.02);
  const canInvoicePdf = restaurant && hasPlanFeature(restaurant, 'invoice');

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-hidden rounded-xl bg-white shadow-xl flex flex-col">
        <div className="border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-semibold text-gray-900">
            {loading ? 'Loading…' : `Manage bill — Table ${table?.tableNumber ?? ''}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-4 space-y-4">
          {error && (
            <Alert variant="error" onDismiss={() => setError('')}>
              {error}
            </Alert>
          )}
          {success && (
            <Alert variant="success" onDismiss={() => setSuccess('')}>
              {success}
            </Alert>
          )}

          {loading && <p className="text-gray-500 py-6 text-center">Loading bill…</p>}

          {!loading && bill?.noSession && (
            <p className="text-gray-500">No active session for this table.</p>
          )}

          {!loading && bill && !bill.noSession && (
            <>
              {offerOnSession && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  This session has an offer discount (₹{(bd.offerDiscountTotal ?? 0).toFixed(2)}). To apply a manual
                  discount instead of stacking, check &quot;Replace offer discounts&quot; below.
                </div>
              )}

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-gray-800">Line items</h3>
                {bill.orders?.length === 0 ? (
                  <p className="text-sm text-gray-500">No orders yet.</p>
                ) : (
                  bill.orders.map((order) => (
                    <div key={order._id} className="rounded-lg border border-gray-100 bg-gray-50 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-medium text-gray-800">Order #{order.orderNumber}</div>
                        <KotReprintMenu
                          order={{ ...order, restaurantId }}
                          printerType={printerType}
                          onSuccess={(msg) => { setSuccess(msg); setTimeout(() => setSuccess(''), 3000); }}
                          onError={(msg) => setError(msg)}
                        />
                      </div>
                      {(order.items || []).map((item, idx) => {
                        const voided = item.billAdjustment?.voided;
                        const key = `${order._id}-${idx}`;
                        const editing = editKey === key;
                        return (
                          <div
                            key={idx}
                            className={`flex flex-wrap items-center gap-2 border-t border-gray-200 pt-2 text-sm ${voided ? 'opacity-50 line-through' : ''}`}
                          >
                            <span className="flex-1 min-w-[120px]">
                              {item.name} × {item.quantity} @ ₹{Number(item.price).toFixed(2)}
                            </span>
                            <span className="font-medium">₹{lineTotal(item).toFixed(2)}</span>
                            {!voided && (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setEditKey(editing ? null : key);
                                    setEditQty(String(item.quantity));
                                    setEditPrice(String(item.price));
                                    setItemReason('wrong_qty');
                                    setItemNote('');
                                  }}
                                >
                                  {editing ? 'Cancel' : 'Edit'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  loading={itemSaving && editKey === key}
                                  onClick={() => saveItemPatch(order._id, idx, 'void', {}, { reason: 'cancelled', note: '' })}
                                >
                                  Void
                                </Button>
                              </>
                            )}
                            {editing && (
                              <div className="w-full flex flex-wrap gap-2 items-end mt-2">
                                <Input
                                  label="Qty"
                                  type="number"
                                  className="w-24"
                                  value={editQty}
                                  onChange={(e) => setEditQty(e.target.value)}
                                />
                                <Input
                                  label="Price"
                                  type="number"
                                  className="w-28"
                                  value={editPrice}
                                  onChange={(e) => setEditPrice(e.target.value)}
                                />
                                <select
                                  className="rounded border border-gray-300 px-2 py-2 text-sm"
                                  value={itemReason}
                                  onChange={(e) => setItemReason(e.target.value)}
                                >
                                  {ITEM_REASONS.map((r) => (
                                    <option key={r.value} value={r.value}>
                                      {r.label}
                                    </option>
                                  ))}
                                </select>
                                <Input
                                  label="Note (if Other)"
                                  className="flex-1 min-w-[140px]"
                                  value={itemNote}
                                  onChange={(e) => setItemNote(e.target.value)}
                                />
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  loading={itemSaving}
                                  onClick={() => {
                                    const q = parseInt(editQty, 10);
                                    const p = parseFloat(editPrice, 10);
                                    if (q === item.quantity && p === item.price) {
                                      setEditKey(null);
                                      return;
                                    }
                                    if (Number.isFinite(q) && q !== item.quantity) {
                                      saveItemPatch(order._id, idx, 'editQty', { newQty: q }, { reason: itemReason, note: itemNote });
                                    } else if (Number.isFinite(p) && p !== item.price) {
                                      saveItemPatch(order._id, idx, 'editPrice', { newPrice: p }, { reason: itemReason, note: itemNote });
                                    }
                                  }}
                                >
                                  Save line
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={applyDiscount} className="rounded-lg border border-gray-200 p-3 space-y-3">
                <h3 className="text-sm font-semibold text-gray-800">Manual discount (session)</h3>
                <div className="flex flex-wrap gap-3 items-center">
                  <label className="flex items-center gap-1 text-sm">
                    <input
                      type="radio"
                      checked={discountType === 'fixed'}
                      onChange={() => setDiscountType('fixed')}
                    />
                    Fixed ₹
                  </label>
                  <label className="flex items-center gap-1 text-sm">
                    <input
                      type="radio"
                      checked={discountType === 'percentage'}
                      onChange={() => setDiscountType('percentage')}
                    />
                    Percent %
                  </label>
                  <Input
                    className="w-32"
                    type="number"
                    step="0.01"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    placeholder={discountType === 'percentage' ? '%' : 'Amount'}
                  />
                </div>
                <select
                  className="w-full rounded border border-gray-300 px-2 py-2 text-sm"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                >
                  {DISCOUNT_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <Input
                  label="Note (required if Other)"
                  value={discountNote}
                  onChange={(e) => setDiscountNote(e.target.value)}
                />
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={replaceOffer}
                    onChange={(e) => setReplaceOffer(e.target.checked)}
                  />
                  Replace offer discounts (ignore promo amounts on this bill)
                </label>
                <div className="flex gap-2">
                  <Button type="submit" variant="primary" loading={discountSaving}>
                    Save discount
                  </Button>
                  <Button type="button" variant="ghost" onClick={clearDiscount} disabled={discountSaving || !bill.manualDiscount}>
                    Remove discount
                  </Button>
                </div>
              </form>

              <div className="rounded-lg bg-gray-50 p-3 text-sm space-y-1 border border-gray-100">
                <div className="flex justify-between">
                  <span>Items subtotal</span>
                  <span>₹{(bd?.rawSubtotal ?? 0).toFixed(2)}</span>
                </div>
                {(bd?.offerDiscountTotal ?? 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Offer discount</span>
                    <span>- ₹{(bd.offerDiscountTotal ?? 0).toFixed(2)}</span>
                  </div>
                )}
                {(bd?.manualDiscountAmount ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>Manager discount</span>
                    <span>- ₹{(bd.manualDiscountAmount ?? 0).toFixed(2)}</span>
                  </div>
                )}
                {bill.gstBreakdown && (
                  <>
                    <div className="flex justify-between pt-1 border-t border-gray-200">
                      <span>Taxable</span>
                      <span>₹{(bill.gstBreakdown.taxableValue ?? 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>GST</span>
                      <span>₹{(bill.gstBreakdown.totalTax ?? 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between font-semibold text-base">
                      <span>Grand total</span>
                      <span>₹{(bill.gstBreakdown.grandTotal ?? 0).toFixed(2)}</span>
                    </div>
                  </>
                )}
              </div>

              <form onSubmit={saveGuest} className="rounded-lg border border-gray-200 p-3 space-y-3">
                <h3 className="text-sm font-semibold text-gray-800">Customer (on bill)</h3>
                <div className="flex flex-wrap gap-3">
                  <Input
                    label="Name"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    className="flex-1 min-w-[140px]"
                  />
                  <Input
                    label="Phone"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    className="flex-1 min-w-[140px]"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm" loading={guestSaving}>
                  Save customer
                </Button>
              </form>

              <div className="rounded-lg border border-gray-200 p-3 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-gray-800">
                    {splitPaymentMode ? 'Split payment' : 'Payment'}
                  </h3>
                  {splitPaymentMode && (
                    <button
                      type="button"
                      className="text-xs text-gray-600 hover:text-gray-900 underline shrink-0"
                      onClick={() => {
                        const first = paymentSplits[0]?.method;
                        if (first && PAYMENT_METHOD_OPTIONS.some((o) => o.value === first)) {
                          setSinglePaymentMethod(first);
                        }
                        setSplitPaymentMode(false);
                      }}
                    >
                      Single payment only
                    </button>
                  )}
                </div>

                {!splitPaymentMode ? (
                  <>
                    <p className="text-xs text-gray-600">Bill total: ₹{grandTotalNum.toFixed(2)}</p>
                    <div className="flex flex-wrap gap-2">
                      {PAYMENT_METHOD_OPTIONS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() => setSinglePaymentMethod(m.value)}
                          className={`rounded-lg border-2 px-4 py-2 text-sm font-medium transition ${
                            singlePaymentMethod === m.value
                              ? 'border-primary-500 bg-primary-50 text-primary-700'
                              : 'border-gray-200 text-gray-600 hover:border-gray-300'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="text-sm font-medium text-primary-600 hover:text-primary-800"
                      onClick={() => {
                        setSplitPaymentMode(true);
                        setPaymentSplits([
                          { method: singlePaymentMethod, amount: grandTotalNum.toFixed(2) },
                        ]);
                      }}
                    >
                      Split across multiple methods...
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-gray-600">
                      Allocated: ₹{allocatedSplits.toFixed(2)} · Bill total: ₹{grandTotalNum.toFixed(2)}
                      {!splitsMatchTotal && (
                        <span className="ml-1 text-amber-700 font-medium">— must equal bill total</span>
                      )}
                    </p>
                    {paymentSplits.map((row, idx) => (
                      <div key={idx} className="flex flex-wrap gap-2 items-end">
                        <select
                          className="rounded border border-gray-300 px-2 py-2 text-sm h-[42px]"
                          value={row.method}
                          onChange={(e) => {
                            const v = e.target.value;
                            setPaymentSplits((rows) => rows.map((r, i) => (i === idx ? { ...r, method: v } : r)));
                          }}
                        >
                          {PAYMENT_METHOD_OPTIONS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                        <Input
                          label="Amount ₹"
                          type="number"
                          step="0.01"
                          min="0"
                          className="w-36"
                          value={row.amount}
                          onChange={(e) => {
                            const v = e.target.value;
                            setPaymentSplits((rows) => rows.map((r, i) => (i === idx ? { ...r, amount: v } : r)));
                          }}
                        />
                        {paymentSplits.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mb-0.5"
                            onClick={() => setPaymentSplits((rows) => rows.filter((_, i) => i !== idx))}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setPaymentSplits((rows) => [...rows, { method: 'upi', amount: '' }])}
                    >
                      Add tender
                    </Button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  variant="secondary"
                  loading={downloadBillLoading}
                  onClick={() => {
                    if (!restaurantId || !tableId) return;
                    setDownloadBillLoading(true);
                    setError('');
                    axios
                      .get(`/restaurants/${restaurantId}/tables/${tableId}/bill-pdf`, { responseType: 'blob' })
                      .then(({ data }) => {
                        const blob = new Blob([data], { type: 'application/pdf' });
                        const link = document.createElement('a');
                        link.href = URL.createObjectURL(blob);
                        link.download = `bill-table-${table?.tableNumber ?? tableId}.pdf`;
                        link.click();
                        URL.revokeObjectURL(link.href);
                        setSuccess('Bill downloaded');
                        setTimeout(() => setSuccess(''), 2500);
                      })
                      .catch(() => setError('Failed to download bill'))
                      .finally(() => setDownloadBillLoading(false));
                  }}
                >
                  Download bill PDF
                </Button>
                {canInvoicePdf && (
                  <Button
                    variant="secondary"
                    loading={downloadInvoiceLoading}
                    onClick={() => {
                      if (!restaurantId || !tableId) return;
                      setDownloadInvoiceLoading(true);
                      setError('');
                      axios
                        .get(`/restaurants/${restaurantId}/tables/${tableId}/invoice-pdf`, { responseType: 'blob' })
                        .then(({ data }) => {
                          const blob = new Blob([data], { type: 'application/pdf' });
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(blob);
                          link.download = `invoice-table-${table?.tableNumber ?? tableId}.pdf`;
                          link.click();
                          URL.revokeObjectURL(link.href);
                          setSuccess('Tax invoice downloaded');
                          setTimeout(() => setSuccess(''), 2500);
                        })
                        .catch(() => setError('Failed to download tax invoice'))
                        .finally(() => setDownloadInvoiceLoading(false));
                    }}
                  >
                    Download tax invoice
                  </Button>
                )}
                <Button
                  variant="secondary"
                  loading={printLoading}
                  onClick={() => {
                    setPrintLoading(true);
                    setError('');
                    const done = () => {
                      setSuccess('Sent to printer');
                      setTimeout(() => setSuccess(''), 3000);
                    };
                    const billForPrint = {
                      ...bill,
                      customerName: guestName.trim() || bill.customerName,
                      customerPhone: guestPhone.trim() || bill.customerPhone,
                    };
                    if (printerType === 'browser') {
                      try {
                        printInvoiceViaBrowser(billForPrint, restaurant);
                        done();
                      } catch (err) {
                        setError(err.message || 'Print failed');
                      } finally {
                        setPrintLoading(false);
                      }
                      return;
                    }
                    if (printerType === 'usb') {
                      if (!isWebUsbSupported()) {
                        setError('WebUSB is not supported in this browser. Use Chrome or Edge over HTTPS.');
                        setPrintLoading(false);
                        return;
                      }
                      axios
                        .get(`/restaurants/${restaurantId}/tables/${tableId}/invoice-escpos`, {
                          responseType: 'arraybuffer',
                        })
                        .then(({ data }) => printEscPosViaUsb(data))
                        .then(done)
                        .catch((err) => setError(err.response?.data?.error || err.message || 'Print failed'))
                        .finally(() => setPrintLoading(false));
                      return;
                    }
                    if (printerType === 'local') {
                      if (!isBluetoothSupported()) {
                        setError('Web Bluetooth is not supported. Use Chrome or Edge.');
                        setPrintLoading(false);
                        return;
                      }
                      axios
                        .get(`/restaurants/${restaurantId}/tables/${tableId}/invoice-escpos`, {
                          responseType: 'arraybuffer',
                        })
                        .then(({ data }) => printEscPosViaBluetooth(data))
                        .then(done)
                        .catch((err) => setError(err.response?.data?.error || err.message || 'Print failed'))
                        .finally(() => setPrintLoading(false));
                      return;
                    }
                    axios
                      .post(`/restaurants/${restaurantId}/tables/${tableId}/print-invoice`)
                      .then(done)
                      .catch((err) => setError(err.response?.data?.error || 'Print failed'))
                      .finally(() => setPrintLoading(false));
                  }}
                >
                  Print invoice
                </Button>
                <Button
                  variant="primary"
                  loading={billDoneLoading}
                  disabled={!splitsMatchTotal}
                  onClick={() => {
                    if (!splitsMatchTotal) return;
                    setBillDoneLoading(true);
                    axios
                      .post(`/restaurants/${restaurantId}/tables/${tableId}/bill-done`, {
                        paymentSplits: splitPaymentMode
                          ? paymentSplits.map((r) => ({
                              method: r.method,
                              amount: parseFloat(r.amount, 10) || 0,
                            }))
                          : [{ method: singlePaymentMethod, amount: grandTotalNum }],
                      })
                      .then(() => {
                        onRefresh?.();
                        onClose();
                      })
                      .catch((err) => setError(err.response?.data?.error || 'Failed to mark bill done'))
                      .finally(() => setBillDoneLoading(false));
                  }}
                >
                  Mark bill done
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
