import { useState } from 'react';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import GroupOrderJoin from '../../components/menu/GroupOrderJoin.jsx';
import DeliverySection from '../../components/menu/DeliverySection.jsx';

/**
 * #321 Bug 1 — this used to be declared INSIDE MorePage's render body.
 *
 * A component defined during render gets a new function identity on every
 * render, so React cannot match it to the previous tree: it unmounts the whole
 * subtree and mounts a fresh one. Every keystroke in a delivery field therefore
 * destroyed the <input> it was typed into and the caret went with it — the
 * customer had to tap the box again after every single character.
 *
 * It must stay at module scope. Moving it back inside, even "temporarily",
 * brings the bug straight back and no test of MorePage's markup would notice.
 */
function CardRow({ icon, label, children, defaultOpen }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
          {icon}
        </span>
        <span className="flex-1 font-medium text-gray-900">{label}</span>
        <span className="text-gray-400">
          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={open ? 'M5 15l7-7 7 7' : 'M9 5l7 7-7 7'} />
          </svg>
        </span>
      </button>
      {open && children && <div className="border-t border-gray-100 px-4 pb-4 pt-2">{children}</div>}
    </div>
  );
}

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
    deliveryPhone,
    setDeliveryPhone,
    deliveryPinCode,
    setDeliveryPinCode,
    deliveryCoords,
    setDeliveryCoords,
    deliveryFeeInfo,
    deliveryCheckLoading,
    saveAddressChecked,
    setSaveAddressChecked,
    savedAddresses,
    selectSavedAddress,
    deleteSavedAddress,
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
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-xl font-semibold text-gray-900">More</h1>

        {!deliveryOnly && (
          <CardRow
            icon={<span className="text-lg">👥</span>}
            label="Group order"
            defaultOpen
          >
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
                <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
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
          </CardRow>
        )}

        {menu?.deliveryEnabled && (
          <CardRow icon={<span className="text-lg">🚗</span>} label="Delivery" defaultOpen>
            <DeliverySection
              orderType={orderType}
              onOrderTypeChange={setOrderType}
              deliveryEnabled={menu.deliveryEnabled}
              deliveryAddress={deliveryAddress}
              deliveryLandmark={deliveryLandmark}
              onDeliveryAddressChange={setDeliveryAddress}
              onDeliveryLandmarkChange={setDeliveryLandmark}
              deliveryPhone={deliveryPhone}
              onDeliveryPhoneChange={setDeliveryPhone}
              deliveryPinCode={deliveryPinCode}
              onDeliveryPinCodeChange={setDeliveryPinCode}
              deliveryCoords={deliveryCoords}
              onDeliveryCoordsChange={setDeliveryCoords}
              deliveryFeeInfo={deliveryFeeInfo}
              deliveryCheckLoading={deliveryCheckLoading}
              saveAddressChecked={saveAddressChecked}
              onSaveAddressCheckedChange={setSaveAddressChecked}
              savedAddresses={savedAddresses}
              onSelectSavedAddress={selectSavedAddress}
              onDeleteSavedAddress={deleteSavedAddress}
              minOrderValue={minOrderValue}
              deliveryOnly={deliveryOnly}
            />
          </CardRow>
        )}

        <CardRow icon={<span className="text-lg">👤</span>} label="Who's dining" defaultOpen>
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
        </CardRow>

        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setMenuChatOpen(true)}
            className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
              <span className="text-lg">💬</span>
            </span>
            <span className="flex-1 font-medium text-gray-900">Ask AI</span>
            <span className="text-gray-400">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
