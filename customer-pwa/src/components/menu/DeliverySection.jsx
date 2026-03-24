export default function DeliverySection({
  orderType,
  onOrderTypeChange,
  deliveryEnabled,
  deliveryAddress,
  deliveryLandmark,
  onDeliveryAddressChange,
  onDeliveryLandmarkChange,
  deliveryPhone,
  onDeliveryPhoneChange,
  deliveryPinCode,
  onDeliveryPinCodeChange,
  deliveryCoords,
  onDeliveryCoordsChange,
  deliveryFeeInfo,
  deliveryCheckLoading,
  saveAddressChecked,
  onSaveAddressCheckedChange,
  savedAddresses = [],
  onSelectSavedAddress,
  onDeleteSavedAddress,
  minOrderValue,
  deliveryOnly = false,
}) {
  if (!deliveryEnabled) return null;

  const handleUseLocation = () => {
    if (!navigator?.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        onDeliveryCoordsChange?.([longitude, latitude]);
      },
      () => {},
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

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
          {savedAddresses.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-gray-600">Saved addresses</p>
              {savedAddresses.map((addr, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelectSavedAddress?.(addr)}
                    className="flex-1 text-left text-sm"
                  >
                    <span className="font-medium">{addr.address}</span>
                    {addr.pinCode && (
                      <span className="ml-1 text-gray-500">— {addr.pinCode}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavedAddress?.(i)}
                    className="text-xs text-red-600 hover:underline"
                    aria-label="Remove address"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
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
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="Pin code (6 digits) *"
              value={deliveryPinCode}
              onChange={(e) => onDeliveryPinCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={handleUseLocation}
              className="shrink-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700"
            >
              Use location
            </button>
          </div>
          <input
            type="tel"
            placeholder="Phone *"
            value={deliveryPhone}
            onChange={(e) => onDeliveryPhoneChange(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {deliveryPinCode.trim().length === 6 && (
            <div className="rounded-lg border border-gray-200 bg-white p-2 text-sm">
              {deliveryCheckLoading ? (
                <span className="text-gray-500">Checking delivery area…</span>
              ) : deliveryFeeInfo?.deliverable === false ? (
                <span className="text-red-600">{deliveryFeeInfo?.message || 'We don\'t deliver to your area'}</span>
              ) : deliveryFeeInfo?.deliverable === true ? (
                <div>
                  <span className="text-green-700">Deliverable</span>
                  {deliveryFeeInfo.totalDeliveryFee != null && deliveryFeeInfo.totalDeliveryFee > 0 && (
                    <span className="ml-2 text-gray-600">
                      — {deliveryFeeInfo.surcharge > 0
                        ? <>₹{deliveryFeeInfo.deliveryCharge ?? 0} + ₹{deliveryFeeInfo.surcharge} surcharge = ₹{deliveryFeeInfo.totalDeliveryFee}</>
                        : <>₹{deliveryFeeInfo.totalDeliveryFee}</>} delivery
                      {deliveryFeeInfo.estimatedMinutes != null && (
                        <span className="ml-1">(~{deliveryFeeInfo.estimatedMinutes} min)</span>
                      )}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          )}
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={saveAddressChecked}
              onChange={(e) => onSaveAddressCheckedChange?.(e.target.checked)}
              className="rounded border-gray-300"
            />
            <span className="text-sm text-gray-600">Save this address</span>
          </label>
          {minOrderValue > 0 && (
            <p className="text-xs text-gray-500">Min. order ₹{minOrderValue}</p>
          )}
        </div>
      )}
    </>
  );
}
