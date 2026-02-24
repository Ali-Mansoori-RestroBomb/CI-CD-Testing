import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { loadSession } from '../../orderStorage.js';
import BillView from '../../BillView.jsx';

export default function OrdersPage() {
  const ctx = useCustomerSession();
  const {
    deliveryOnly,
    tableInfo,
    effectiveTableToken,
    currentOrderFromStorage,
    currentOrderStatusLabel,
    sessionOrders,
    requestBillLoading,
    requestBillSent,
    billRequestedAt,
    requestedAt,
    paymentConfig,
    sessionPaymentStatus,
    payingOnline,
    handlePayBillOnline,
    handleViewOrderStatus,
    handleRequestBill,
    handleBillOrderMore,
  } = ctx;

  const session =
    tableInfo?.restaurantId && effectiveTableToken
      ? loadSession(tableInfo.restaurantId, effectiveTableToken)
      : { orders: [], restaurantName: '', tableNumber: null };

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-white px-4 pb-6 pt-5">
      <div className="mx-auto max-w-md space-y-5">
        <header className="mb-2">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Orders</h1>
          <p className="mt-0.5 text-sm text-gray-500">Your orders and bill</p>
        </header>

        {currentOrderFromStorage && (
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

        {!currentOrderFromStorage && sessionOrders.length === 0 && (
          <p className="rounded-2xl bg-white/80 px-4 py-3 text-sm text-gray-500 shadow-sm ring-1 ring-gray-100">
            No active order. Place an order from the Menu tab.
          </p>
        )}

        <BillView
          session={{
            orders: session.orders,
            restaurantName: tableInfo?.restaurantName ?? session.restaurantName,
            tableNumber: tableInfo?.tableNumber ?? session.tableNumber,
          }}
          onOrderMore={handleBillOrderMore}
          onRequestBill={handleRequestBill}
          requestBillLoading={requestBillLoading}
          requestBillSent={requestBillSent}
          billRequestedAt={billRequestedAt}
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
