import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { loadSession } from '../../orderStorage.js';
import BillView from '../../BillView.jsx';

/** Compute GST breakdown from session orders and restaurant GST % (for bill summary). */
function computeGstBreakdown(orders, gstRatePercent) {
  if (!orders?.length) return null;
  const taxableValue = orders.reduce((sum, order) => {
    const subtotal = Number(order.subtotal);
    const total = Number(order.total);
    return sum + (Number.isFinite(subtotal) ? subtotal : (Number.isFinite(total) ? total : 0));
  }, 0);
  if (taxableValue <= 0) return null;
  const rate = Number(gstRatePercent);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const halfRate = rate / 2;
  const cgstAmount = (taxableValue * halfRate) / 100;
  const sgstAmount = (taxableValue * halfRate) / 100;
  return {
    taxableValue,
    cgstPercent: halfRate,
    sgstPercent: halfRate,
    cgstAmount,
    sgstAmount,
    totalTax: cgstAmount + sgstAmount,
    grandTotal: taxableValue + cgstAmount + sgstAmount,
  };
}

export default function OrdersPage() {
  const navigate = useNavigate();
  const ctx = useCustomerSession();
  const {
    sessionBasePath,
    tableInfo,
    effectiveTableToken,
    currentOrderFromStorage,
    currentOrderStatus,
    currentOrderStatusLabel,
    handleClearCurrentOrderAndOrderAgain,
    sessionOrders,
    requestBillLoading,
    requestBillSent,
    billRequestedAt,
    requestedAt,
    paymentConfig,
    sessionPaymentStatus,
    payingOnline,
    menu,
    customerBill,
    handlePayBillOnline,
    orderResult,
    handleViewOrderStatus,
    handleRequestBill,
    handleBillOrderMore,
    isCounter,
  } = ctx;

  const session =
    tableInfo?.restaurantId && effectiveTableToken
      ? loadSession(tableInfo.restaurantId, effectiveTableToken)
      : { orders: [], restaurantName: '', tableNumber: null };

  const gstBreakdown = useMemo(() => {
    if (customerBill?.gstBreakdown) return null;
    return computeGstBreakdown(session.orders, menu?.gstRatePercent);
  }, [session.orders, menu?.gstRatePercent, customerBill?.gstBreakdown]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-white px-4 pb-6 pt-5">
      <div className="mx-auto max-w-md space-y-5">
        <header className="mb-2">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Orders</h1>
          <p className="mt-0.5 text-sm text-gray-500">Your orders and bill</p>
        </header>

        {(currentOrderStatus === 'pending_approval' || currentOrderFromStorage?.status === 'pending_approval') && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm ring-1 ring-amber-100 animate-pulse">
            <p className="text-sm font-medium text-amber-900">
              Your order is awaiting captain approval. You&apos;ll be notified once confirmed.
            </p>
          </div>
        )}

        {(currentOrderStatus === 'rejected' || currentOrderFromStorage?.status === 'rejected') && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm ring-1 ring-red-100">
            <p className="text-sm font-semibold text-red-900">Order declined</p>
            {(currentOrderFromStorage?.captainNote) && (
              <p className="mt-1 text-sm text-red-800">{currentOrderFromStorage.captainNote}</p>
            )}
            <button
              type="button"
              onClick={handleClearCurrentOrderAndOrderAgain}
              className="mt-3 w-full rounded-lg bg-red-600 py-2.5 text-sm font-medium text-white hover:bg-red-700"
            >
              Order again
            </button>
          </div>
        )}

        {currentOrderFromStorage && currentOrderStatus !== 'rejected' && currentOrderFromStorage?.status !== 'rejected' && (
          <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm ring-1 ring-gray-100">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Current order</p>
            <button
              type="button"
              onClick={handleViewOrderStatus}
              className="w-full rounded-xl border-2 border-primary-200 bg-primary-50/80 px-4 py-3.5 text-left text-sm font-medium text-primary-800 transition hover:bg-primary-100/80 active:scale-[0.99]"
              aria-label="View order status"
            >
              <span className="font-semibold">
                {currentOrderFromStorage.orderNumber
                  ? `#${currentOrderFromStorage.orderNumber}`
                  : 'Order'}
              </span>
              {currentOrderStatusLabel && (
                <span className="ml-1.5 text-primary-600">· {currentOrderStatusLabel}</span>
              )}
            </button>
          </div>
        )}

        {(() => {
          const counterOrder =
            (orderResult?.orderType === 'counter' ? orderResult : null) ||
            (currentOrderFromStorage?.orderType === 'counter' ? currentOrderFromStorage : null);
          if (!counterOrder) return null;
          const counterStatus = currentOrderStatus || counterOrder.status;
          return (
            <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm ring-1 ring-gray-100 text-center">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Your token</p>
              <p className="mt-1 text-4xl font-black text-primary-600">
                #{counterOrder.tokenNumber ?? counterOrder.orderNumber}
              </p>
              {counterStatus === 'ready' && (
                <div className="mt-3 rounded-xl border border-green-200 bg-green-50 p-3">
                  <p className="text-sm font-semibold text-green-800">
                    Ready! Please collect at the counter.
                  </p>
                </div>
              )}
            </div>
          );
        })()}

        {!currentOrderFromStorage && sessionOrders.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-sm">
            <span className="mb-4 text-5xl" aria-hidden>📋</span>
            <h2 className="text-lg font-semibold text-gray-900">No orders yet</h2>
            <p className="mt-1 text-sm text-gray-500">Your order history will appear here.</p>
            <button
              type="button"
              onClick={() => navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu')}
              className="mt-6 rounded-xl bg-primary-600 px-6 py-3 text-sm font-semibold text-white"
            >
              Go to menu
            </button>
          </div>
        )}

        <BillView
          session={{
            orders: session.orders,
            restaurantName: tableInfo?.restaurantName ?? session.restaurantName,
            tableNumber: tableInfo?.tableNumber ?? session.tableNumber,
          }}
          customerBill={customerBill}
          gstBreakdown={gstBreakdown}
          onOrderMore={handleBillOrderMore}
          onRequestBill={handleRequestBill}
          requestBillLoading={requestBillLoading}
          requestBillSent={requestBillSent}
          billRequestedAt={billRequestedAt}
          showRequestBill={!isCounter}
          requestedAt={requestedAt}
          paymentConfig={paymentConfig}
          sessionPaymentStatus={sessionPaymentStatus}
          payingOnline={payingOnline}
          onPayOnline={handlePayBillOnline}
        />
      </div>
    </div>
  );
}
