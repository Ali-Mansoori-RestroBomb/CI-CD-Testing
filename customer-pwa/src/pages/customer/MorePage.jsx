import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import GroupOrderJoin from '../../components/menu/GroupOrderJoin.jsx';
import DeliverySection from '../../components/menu/DeliverySection.jsx';

export default function MorePage() {
  const ctx = useCustomerSession();
  const {
    deliveryOnly,
    menu,
    orderType,
    setOrderType,
    deliveryAddress,
    deliveryLandmark,
    setDeliveryAddress,
    setDeliveryLandmark,
    minOrderValue,
    groupStarting,
    groupJoinCodeInput,
    setGroupJoinCodeInput,
    groupJoinError,
    setGroupJoinError,
    handleStartGroup,
    handleJoinByCode,
    setMenuChatOpen,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
  } = ctx;

  return (
    <div className="min-h-screen bg-gray-50 p-4">
      <div className="mx-auto max-w-md space-y-6">
        <h1 className="text-xl font-semibold text-gray-900">More</h1>

        {!deliveryOnly && (
          <section>
            <h2 className="mb-2 text-sm font-medium text-gray-700">Group order</h2>
            <GroupOrderJoin
              onStartGroup={handleStartGroup}
              groupStarting={groupStarting}
              groupJoinCodeInput={groupJoinCodeInput}
              onJoinCodeChange={setGroupJoinCodeInput}
              onJoinByCode={handleJoinByCode}
              groupJoinError={groupJoinError}
              onClearJoinError={() => setGroupJoinError('')}
            />
          </section>
        )}

        {menu?.deliveryEnabled && (
          <section>
            <h2 className="mb-2 text-sm font-medium text-gray-700">Order type</h2>
            <DeliverySection
              orderType={orderType}
              onOrderTypeChange={setOrderType}
              deliveryEnabled={menu.deliveryEnabled}
              deliveryAddress={deliveryAddress}
              deliveryLandmark={deliveryLandmark}
              onDeliveryAddressChange={setDeliveryAddress}
              onDeliveryLandmarkChange={setDeliveryLandmark}
              minOrderValue={minOrderValue}
              deliveryOnly={deliveryOnly}
            />
          </section>
        )}

        <section>
          <h2 className="mb-2 text-sm font-medium text-gray-700">Who&apos;s dining</h2>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <input
              type="text"
              placeholder="Your name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              type="tel"
              placeholder="Phone"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </section>

        <section>
          <button
            type="button"
            onClick={() => setMenuChatOpen(true)}
            className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-left text-sm font-medium text-gray-700 shadow-sm"
          >
            Ask the menu (chat)
          </button>
        </section>
      </div>
    </div>
  );
}
