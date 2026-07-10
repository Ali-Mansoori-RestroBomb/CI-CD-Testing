import { useMemo, useState } from 'react';

const ChevronDown = () => (
  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
);
const ChevronUp = () => (
  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
);

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function BillView({
  session,
  customerBill = null,
  gstBreakdown = null,
  onOrderMore,
  onRequestBill,
  requestBillLoading,
  requestBillSent,
  requestedAt,
  billRequestedAt,
  paymentConfig,
  onPayOnline,
  payingOnline,
  sessionPaymentStatus,
  showRequestBill = true,
}) {
  const { orders: sessionOrders = [], restaurantName, tableNumber } = session;
  const billRequested = requestBillSent || !!(billRequestedAt ?? requestedAt);
  const displayRequestedAt = requestedAt ?? billRequestedAt;
  const isPaid = sessionPaymentStatus === 'paid';
  const { grandTotal, byOrder } = useMemo(() => {
    const orders = customerBill?.orders?.length ? customerBill.orders : sessionOrders;
    let total = 0;
    const list = orders.map((o) => {
      const orderTotal =
        Number(o.subtotal) ||
        (o.items || []).reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0) ||
        Number(o.total) ||
        0;
      total += orderTotal;
      return { ...o, orderTotal };
    });
    const serverGrand = customerBill?.gstBreakdown?.grandTotal ?? customerBill?.grandTotal;
    return { grandTotal: serverGrand != null ? Number(serverGrand) : total, byOrder: list };
  }, [customerBill, sessionOrders]);
  const gstBreakdownEffective = customerBill?.gstBreakdown ?? gstBreakdown;
  const displayTotal = gstBreakdownEffective?.grandTotal ?? grandTotal;
  const [gstExpanded, setGstExpanded] = useState(false);

  // Show "Pay Online" if post-pay or both, and online is available
  const showPayOnline = !isPaid &&
    paymentConfig?.onlinePaymentsEnabled &&
    paymentConfig?.gateway &&
    (paymentConfig?.dineInPaymentMode === 'post_pay' || paymentConfig?.dineInPaymentMode === 'both');

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm ring-1 ring-gray-100">
        <div className="mb-1 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-100 text-primary-600">
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
          </span>
          <h2 className="text-lg font-semibold text-gray-900">Bill summary</h2>
          <span className={`ml-auto inline-flex items-center rounded-full px-3 py-1 text-sm font-semibold ${isPaid ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
            {isPaid ? 'Paid' : 'Pending'}
          </span>
        </div>
        {restaurantName && (
          <p className="text-gray-700 font-medium">{restaurantName}</p>
        )}
        {tableNumber != null && (
          <p className="text-sm text-gray-500">Table {tableNumber}</p>
        )}
      </div>

      <div className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm ring-1 ring-gray-100">
        {byOrder.length === 0 ? (
          <p className="py-4 text-center text-gray-500">No orders in this session.</p>
        ) : (
          <div className="space-y-0">
            <p className="mb-4 text-sm text-gray-600">For splitting: each order below can be paid separately.</p>
            {byOrder.map((order, orderIndex) => (
              <div key={order._id || order.orderNumber} className={`border-b border-gray-100 py-4 last:border-0 ${orderIndex % 2 === 1 ? 'bg-gray-50 -mx-5 px-5' : ''}`}>
                <div className="mb-2 flex justify-between text-sm">
                  <span className="font-medium text-gray-900">Order #{order.checkNumber || order.orderNumber}</span>
                  <span className="text-gray-500">{formatTime(order.createdAt)}</span>
                </div>
                <ul className="space-y-1.5 text-sm text-gray-700">
                  {(order.items || []).map((item, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''} × {item.quantity}</span>
                      <span className="shrink-0">₹{(item.price * item.quantity).toFixed(2)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex justify-end text-sm font-medium text-gray-900">
                  Subtotal for this order: ₹{(order.orderTotal ?? 0).toFixed(2)}
                </div>
              </div>
            ))}
            <div className="space-y-1.5 border-t border-gray-200 pt-4">
              {customerBill && (customerBill.rawSubtotal != null || customerBill.managerDiscountAmount > 0 || customerBill.offerDiscountTotal > 0) && (
                <>
                  {customerBill.rawSubtotal != null && (
                    <div className="flex justify-between text-sm text-gray-600">
                      <span>Subtotal (items)</span>
                      <span>₹{Number(customerBill.rawSubtotal).toFixed(2)}</span>
                    </div>
                  )}
                  {customerBill.offerDiscountTotal > 0 && (
                    <div className="flex justify-between text-sm text-emerald-700">
                      <span>Offer discount</span>
                      <span>- ₹{Number(customerBill.offerDiscountTotal).toFixed(2)}</span>
                    </div>
                  )}
                  {customerBill.managerDiscountAmount > 0 && (
                    <div className="flex justify-between text-sm text-gray-700">
                      <span>Manager discount</span>
                      <span>- ₹{Number(customerBill.managerDiscountAmount).toFixed(2)}</span>
                    </div>
                  )}
                </>
              )}
              {gstBreakdownEffective ? (
                <>
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Taxable amount</span>
                    <span>₹{(gstBreakdownEffective.taxableValue ?? displayTotal).toFixed(2)}</span>
                  </div>
                  {gstExpanded ? (
                    <>
                      <div className="flex justify-between text-sm text-gray-600">
                        <span>CGST @ {(gstBreakdownEffective.cgstPercent ?? 0).toFixed(1)}%</span>
                        <span>₹{(gstBreakdownEffective.cgstAmount ?? 0).toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-sm text-gray-600">
                        <span>SGST @ {(gstBreakdownEffective.sgstPercent ?? 0).toFixed(1)}%</span>
                        <span>₹{(gstBreakdownEffective.sgstAmount ?? 0).toFixed(2)}</span>
                      </div>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setGstExpanded((e) => !e)}
                    className="flex w-full items-center justify-center gap-1 py-1.5 text-xs font-medium text-primary-600 hover:text-primary-700"
                  >
                    {gstExpanded ? <ChevronUp /> : <ChevronDown />}
                    {gstExpanded ? 'Hide tax details' : 'View tax details'}
                  </button>
                  <div className="flex justify-between text-base font-semibold text-gray-900 pt-1">
                    <span>To pay</span>
                    <span>₹{(gstBreakdownEffective.grandTotal ?? grandTotal).toFixed(2)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Item total</span>
                    <span>₹{grandTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-base font-semibold text-gray-900 pt-1">
                    <span>To pay</span>
                    <span>₹{grandTotal.toFixed(2)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {billRequested && !isPaid && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">Request sent. Staff will bring the bill shortly.</p>
          {displayRequestedAt && (
            <p className="mt-1 text-xs text-amber-700">
              Requested at {formatTime(displayRequestedAt)}
            </p>
          )}
        </div>
      )}

      {isPaid && (
        <div className="rounded-xl border border-green-200/80 bg-green-50/80 px-4 py-3 text-sm text-green-900">
          <p className="font-medium">Payment received. Thank you!</p>
        </div>
      )}

      <div className="flex flex-col gap-3 pt-1">
        {!isPaid && (
          <button
            type="button"
            onClick={onOrderMore}
            className="w-full rounded-xl bg-primary-600 py-3.5 font-semibold text-white shadow-sm transition active:scale-[0.98] hover:bg-primary-700"
          >
            Order more
          </button>
        )}

        {/* Pay Online button for post-pay dine-in */}
        {showPayOnline && displayTotal > 0 && (
          <button
            type="button"
            onClick={() => onPayOnline?.(displayTotal)}
            disabled={payingOnline}
            className="w-full rounded-xl bg-blue-600 py-3.5 font-semibold text-white shadow-sm transition active:scale-[0.98] hover:bg-blue-700 disabled:opacity-60"
          >
            {payingOnline ? 'Processing…' : `Pay Online – ₹${displayTotal.toFixed(2)}`}
          </button>
        )}

        {showRequestBill && !isPaid && (
          <button
            type="button"
            onClick={onRequestBill}
            disabled={requestBillLoading || billRequested}
            className="w-full rounded-xl border-2 border-amber-400 bg-amber-50 py-3.5 font-semibold text-amber-800 disabled:opacity-60 transition active:scale-[0.98] hover:bg-amber-100"
          >
            {billRequested ? 'Sent' : requestBillLoading ? 'Sending…' : 'Request bill'}
          </button>
        )}
      </div>
    </div>
  );
}
