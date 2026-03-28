import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';

const STATUS_STEPS = [
  { key: 'received', label: 'Received' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
];

export default function OrderStatusPanel({ open, onClose }) {
  const { orderResult, orderStatus, currentOrderFromStorage, currentOrderStatus } = useCustomerSession();

  const order = orderResult || currentOrderFromStorage;
  const status = orderStatus || currentOrderStatus || 'received';

  if (!open || !order) return null;

  const tokenNumber = order.tokenNumber ?? order.orderNumber;
  const currentStepIndex = STATUS_STEPS.findIndex((s) => s.key === status);

  return (
    <div className="fixed inset-0 z-50 flex flex-col">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden />
      <div className="animate-slide-up rounded-b-2xl bg-white px-4 pb-6 pt-3 shadow-xl">
        <div className="mb-3 flex justify-center">
          <div className="h-1 w-10 rounded-full bg-gray-300" />
        </div>

        <div className="text-center">
          <p className="text-sm font-medium text-gray-500">Your token</p>
          <p className="mt-1 text-4xl font-black text-primary-600 animate-token-scale">#{tokenNumber}</p>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2">
          {STATUS_STEPS.map((step, i) => {
            const isActive = i <= currentStepIndex;
            const isCurrent = i === currentStepIndex;
            return (
              <div key={step.key} className="flex items-center gap-2">
                {i > 0 && (
                  <div
                    className={`h-0.5 w-8 rounded-full transition-colors ${isActive ? 'bg-primary-500' : 'bg-gray-200'}`}
                  />
                )}
                <div className="flex flex-col items-center gap-1">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                      isActive
                        ? isCurrent
                          ? 'bg-primary-600 text-white'
                          : 'bg-primary-100 text-primary-700'
                        : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {isActive && i < currentStepIndex ? '✓' : i + 1}
                  </div>
                  <span
                    className={`text-xs font-medium ${isCurrent ? 'text-primary-700' : 'text-gray-400'}`}
                  >
                    {step.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {status === 'ready' && (
          <div className="mt-4 rounded-xl border border-green-200 bg-green-50 p-3 text-center">
            <p className="text-sm font-semibold text-green-800">
              Ready! Please collect at the counter.
            </p>
          </div>
        )}

        {order.items?.length > 0 && (
          <div className="mt-4 space-y-1">
            {order.items.map((item, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-gray-600">
                  {item.name} × {item.quantity || 1}
                </span>
                <span className="font-medium text-gray-900">
                  ₹{(item.price || 0) * (item.quantity || 1)}
                </span>
              </div>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-gray-100 py-2.5 text-sm font-semibold text-gray-700 transition active:scale-[0.98]"
        >
          Back to menu
        </button>
      </div>
    </div>
  );
}
