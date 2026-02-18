export default function DeliverySection({
  orderType,
  onOrderTypeChange,
  deliveryEnabled,
  deliveryAddress,
  deliveryLandmark,
  onDeliveryAddressChange,
  onDeliveryLandmarkChange,
  minOrderValue,
  deliveryOnly = false,
}) {
  if (!deliveryEnabled) return null;

  return (
    <>
      {!deliveryOnly && (
        <div className="mx-auto max-w-2xl pb-2">
          <div className="flex gap-2 rounded-lg border border-gray-200 bg-white p-2">
            <button
              type="button"
              onClick={() => onOrderTypeChange('dine_in')}
              className={`flex-1 rounded-md py-2 text-sm font-medium ${
                orderType === 'dine_in' ? 'bg-primary-600 text-white' : 'text-gray-600'
              }`}
            >
              Dine in
            </button>
            <button
              type="button"
              onClick={() => onOrderTypeChange('delivery')}
              className={`flex-1 rounded-md py-2 text-sm font-medium ${
                orderType === 'delivery' ? 'bg-primary-600 text-white' : 'text-gray-600'
              }`}
            >
              Delivery
            </button>
          </div>
        </div>
      )}
      {(orderType === 'delivery' || deliveryOnly) && (
        <div className="mx-auto max-w-2xl space-y-2 px-4 pb-2">
          <input
            type="text"
            placeholder="Delivery address *"
            value={deliveryAddress}
            onChange={(e) => onDeliveryAddressChange(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Landmark (optional)"
            value={deliveryLandmark}
            onChange={(e) => onDeliveryLandmarkChange(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {minOrderValue > 0 && (
            <p className="text-xs text-gray-500">Min. order ₹{minOrderValue}</p>
          )}
        </div>
      )}
    </>
  );
}
