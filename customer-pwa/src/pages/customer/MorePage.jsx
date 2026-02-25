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
    handleLeaveGroup,
    copyJoinLink,
    isGroupOrder,
    isGroupStarter,
    joinCode,
    groupMemberCount,
    setMenuChatOpen,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
  } = ctx;

  const canLeaveGroup = !isGroupStarter || groupMemberCount <= 1;

  return (
    <div className="min-h-screen bg-gray-50 p-4">
      <div className="mx-auto max-w-md space-y-6">
        <h1 className="text-xl font-semibold text-gray-900">More</h1>

        {!deliveryOnly && (
          <section>
            <h2 className="mb-2 text-sm font-medium text-gray-700">Group order</h2>
            {isGroupOrder ? (
              <div className="rounded-xl border border-primary-200 bg-primary-50 p-4">
                <div className="flex flex-col gap-3">
                  <span className="font-medium text-primary-800">Group order</span>
                  {isGroupStarter ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-white px-3 py-2 font-mono text-sm font-medium text-primary-900">
                          {joinCode}
                        </span>
                        <button
                          type="button"
                          onClick={copyJoinLink}
                          className="rounded-lg border border-primary-300 bg-white px-3 py-2 text-sm font-medium text-primary-700"
                        >
                          Copy link
                        </button>
                      </div>
                      <div className="mt-2 rounded-lg bg-white/60 p-3 text-xs text-primary-800">
                        <p className="mb-1.5 font-medium">How to share your group code</p>
                        <ol className="list-decimal list-inside space-y-1">
                          <li>Share the code above with friends, or tap &quot;Copy link&quot; and send it.</li>
                          <li>Friends open this restaurant (scan the same table QR or use the link).</li>
                          <li>They go to the <strong>More</strong> tab, enter the code and tap <strong>Join</strong>.</li>
                        </ol>
                      </div>
                    </>
                  ) : (
                    <span className="text-sm text-primary-700">You&apos;re in a group order</span>
                  )}
                  {canLeaveGroup ? (
                    <button
                      type="button"
                      onClick={handleLeaveGroup}
                      className="self-start text-sm font-medium text-primary-600 underline"
                    >
                      Leave group
                    </button>
                  ) : (
                    <span className="text-sm text-gray-500">You can leave only when others have left.</span>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="mb-3 rounded-lg border border-gray-200 bg-white p-3 text-xs text-gray-600">
                  <p className="mb-1.5 font-medium text-gray-700">How to join via group code</p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>Scan the table QR at the restaurant (or open the link shared by your friend).</li>
                    <li>Go to the <strong>More</strong> tab (bottom navigation).</li>
                    <li>Enter the 6-letter code from your friend and tap <strong>Join</strong>.</li>
                  </ol>
                </div>
                <GroupOrderJoin
                  onStartGroup={handleStartGroup}
                  groupStarting={groupStarting}
                  groupJoinCodeInput={groupJoinCodeInput}
                  onJoinCodeChange={setGroupJoinCodeInput}
                  onJoinByCode={handleJoinByCode}
                  groupJoinError={groupJoinError}
                  onClearJoinError={() => setGroupJoinError('')}
                />
              </>
            )}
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
