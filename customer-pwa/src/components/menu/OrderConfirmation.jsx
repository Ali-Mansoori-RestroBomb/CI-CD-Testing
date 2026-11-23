import { useState, useEffect, useRef } from 'react';
import { submitReview, submitComplaint, uploadPhoto } from '@/api.js';
import { COMPLAINT_CATEGORIES } from '@/constants/menu.js';
import { orderDisplayNo } from '@/utils/orderNumber.js';

const STEPS = ['received', 'preparing', 'ready', 'served'];
const STEP_ORDER = { received: 0, preparing: 1, ready: 2, served: 3, delivered: 3 };
const COURSE_LABELS = { 1: 'Starters', 2: 'Main Course', 3: 'Rice/Bread', 4: 'Desserts', 5: 'Beverages' };
const WAVE_STATUS_MSG = {
  queued: 'Up next',
  active: 'Being prepared',
  done_cooking: 'Almost at your table!',
  served: 'Served',
};

export default function OrderConfirmation({
  orderResult,
  orderStatus,
  waveProgress,
  served,
  reviewSubmitted,
  setReviewSubmitted,
  complaintView,
  setComplaintView,
  complaintSubmitted,
  setComplaintSubmitted,
  customer,
  customerName,
  customerPhone,
  onFeedbackComplete,
  onOrderAgain,
  onViewBill,
  sessionOrderCount,
  quickAddItems = [],
  onQuickAdd,
  isCounter = false,
  labels,
  restaurantId,
  restaurantName,
  onAskPush,
  pushRegisteredForOrderId,
  isPermissionDenied,
  onShowRecovery,
}) {
  const [dishRatings, setDishRatings] = useState(() =>
    (orderResult.items || []).map((item) => ({
      menuItemId: item.menuItemId,
      menuItemName: item.name,
      stars: 0,
      comment: '',
    }))
  );
  const [deliveryRating, setDeliveryRating] = useState({
    speed: 0,
    packaging: 0,
    riderBehaviour: 0,
    comment: '',
  });
  const [complaintCategory, setComplaintCategory] = useState('');
  const [complaintDescription, setComplaintDescription] = useState('');
  const [complaintPhotoUrls, setComplaintPhotoUrls] = useState([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [submittingComplaint, setSubmittingComplaint] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [checkVisible, setCheckVisible] = useState(false);
  const [statusPulse, setStatusPulse] = useState(false);
  const effectiveStatus = orderStatus ?? orderResult?.status;
  const prevStatusRef = useRef(effectiveStatus);

  useEffect(() => {
    const t = setTimeout(() => setCheckVisible(true), 500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (effectiveStatus && effectiveStatus !== prevStatusRef.current) {
      prevStatusRef.current = effectiveStatus;
      setStatusPulse(true);
      if (effectiveStatus === 'ready' && typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([200, 100, 200]);
      }
      const t = setTimeout(() => setStatusPulse(false), 800);
      return () => clearTimeout(t);
    }
  }, [effectiveStatus]);

  const setStars = (index, stars) => {
    setDishRatings((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], stars };
      return next;
    });
  };
  const setComment = (index, comment) => {
    setDishRatings((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], comment };
      return next;
    });
  };

  const handleSubmitReview = () => {
    const hasStars = dishRatings.some((r) => r.stars >= 1 && r.stars <= 5);
    if (!hasStars) {
      setFeedbackError('Please rate at least one item.');
      return;
    }
    setFeedbackError('');
    setSubmittingReview(true);
    submitReview({
      orderId: orderResult._id,
      sessionId: orderResult._id,
      customerId: customer?._id,
      customerName: customerName?.trim() || undefined,
      customerPhone: customerPhone?.trim() || undefined,
      dishRatings: dishRatings
        .filter((r) => r.stars >= 1)
        .map((r) => ({
          menuItemId: r.menuItemId,
          menuItemName: r.menuItemName,
          stars: r.stars,
          comment: r.comment?.trim() || undefined,
        })),
      ...(orderResult.orderType === 'delivery' &&
        (deliveryRating.speed || deliveryRating.packaging || deliveryRating.riderBehaviour) && {
          deliveryRating: {
            speed: deliveryRating.speed || 1,
            packaging: deliveryRating.packaging || 1,
            riderBehaviour: deliveryRating.riderBehaviour || 1,
            comment: deliveryRating.comment?.trim() || undefined,
          },
        }),
    })
      .then(() => setReviewSubmitted(true))
      .catch((err) => setFeedbackError(err.response?.data?.error || 'Failed to submit review'))
      .finally(() => setSubmittingReview(false));
  };

  const handlePhotoSelect = (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    setUploadingPhoto(true);
    const promises = [];
    for (let i = 0; i < Math.min(files.length, 4); i++) {
      const file = files[i];
      if (!file.type.startsWith('image/')) continue;
      const p = new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
      }).then((dataUrl) => uploadPhoto(dataUrl).then((r) => r.url));
      promises.push(p);
    }
    Promise.all(promises)
      .then((urls) => setComplaintPhotoUrls((prev) => [...prev, ...urls].slice(0, 4)))
      .catch(() => setFeedbackError('Photo upload failed'))
      .finally(() => setUploadingPhoto(false));
  };

  const handleSubmitComplaint = () => {
    if (!complaintCategory.trim()) {
      setFeedbackError('Please select a category.');
      return;
    }
    setFeedbackError('');
    setSubmittingComplaint(true);
    submitComplaint({
      orderId: orderResult._id,
      restaurantId: orderResult.restaurantId,
      category: complaintCategory.trim(),
      description: complaintDescription.trim() || undefined,
      photos: complaintPhotoUrls.length ? complaintPhotoUrls : undefined,
    })
      .then(() => setComplaintSubmitted(true))
      .catch((err) => setFeedbackError(err.response?.data?.error || 'Failed to submit complaint'))
      .finally(() => setSubmittingComplaint(false));
  };

  const etaMin = orderResult.estimatedTime != null ? Number(orderResult.estimatedTime) : null;
  const [etaProgress, setEtaProgress] = useState(0);
  useEffect(() => {
    if (etaMin == null || etaMin <= 0 || served) return;
    const createdAt = orderResult.createdAt ? new Date(orderResult.createdAt).getTime() : Date.now();
    const etaMs = etaMin * 60 * 1000;
    const tick = () => {
      const elapsed = Date.now() - createdAt;
      const pct = Math.min(100, (elapsed / etaMs) * 100);
      setEtaProgress(pct);
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, [etaMin, served, orderResult.createdAt]);
  const servedLabel = labels?.served ?? 'Served';
  const statusLabel =
    effectiveStatus === 'received'
      ? 'Received'
      : effectiveStatus === 'preparing'
        ? 'Preparing'
        : effectiveStatus === 'ready'
          ? 'Ready'
          : effectiveStatus === 'served' || effectiveStatus === 'delivered'
            ? servedLabel
            : effectiveStatus === 'pending_approval'
              ? 'Awaiting Captain Approval'
              : effectiveStatus === 'rejected'
                ? 'Order Declined'
                : effectiveStatus
                  ? String(effectiveStatus)
                  : null;
  const isPendingApproval = effectiveStatus === 'pending_approval';

  const currentStepIndex = Math.max(0, STEP_ORDER[effectiveStatus] ?? 0);
  const etaMinNum = etaMin != null ? Number(etaMin) : null;

  // #311: staff rejected the order. Every status except pending_approval used to
  // fall through to the green "Order confirmed!" view below, tracker, ETA and all,
  // so a rejection read as a confirmation. Show the decline and its reason instead.
  if (effectiveStatus === 'rejected') {
    return (
      <div className="min-h-screen bg-gray-50 p-4">
        <div className="mx-auto max-w-md">
          <div className="rounded-xl border border-red-200 bg-white p-6 shadow-sm" role="status">
            <div className="mb-4 flex flex-col items-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white" aria-hidden>
                <svg className="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </div>
              <h2 className="mt-3 text-xl font-semibold text-gray-900">Order declined</h2>
              <p className="text-sm font-medium text-gray-500">{orderDisplayNo(orderResult)}</p>
            </div>
            {orderResult?.captainNote && (
              <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-center text-sm text-red-800">{orderResult.captainNote}</p>
            )}
            <p className="mb-5 text-center text-sm text-gray-600">
              The restaurant couldn&apos;t take this order. You haven&apos;t been charged for it.
            </p>
            {typeof onOrderAgain === 'function' && (
              <button
                type="button"
                onClick={onOrderAgain}
                className="w-full rounded-lg bg-primary-600 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
              >
                Order again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 p-4">
      <div className="mx-auto max-w-md space-y-4">
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          {checkVisible && !isPendingApproval && (
            <div className="mb-4 flex flex-col items-center">
              <div
                className={`flex h-16 w-16 items-center justify-center rounded-full bg-green-500 text-white ${checkVisible ? 'success-pulse' : ''}`}
                aria-hidden
              >
                <svg className="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <h2 className="mt-3 text-xl font-semibold text-gray-900">Order confirmed!</h2>
              {isCounter ? (
                <>
                  <p className="mt-2 text-center text-4xl font-extrabold tracking-wide text-primary-600">
                    #{orderResult.tokenNumber || orderResult.orderNumber}
                  </p>
                  <p className="mt-1 text-sm text-gray-500">Pick up at counter when ready</p>
                  {orderStatus && (
                    <p className={`mt-2 text-sm font-semibold ${
                      orderStatus === 'ready' ? 'text-green-600' :
                      orderStatus === 'preparing' ? 'text-yellow-600 animate-pulse' :
                      'text-gray-500'
                    }`}>
                      {orderStatus === 'ready' ? 'Ready! Pick up at counter' :
                       orderStatus === 'preparing' ? 'Preparing...' :
                       orderStatus === 'served' ? 'Picked up. Thank you!' :
                       'Order received'}
                    </p>
                  )}
                  {orderResult?.queuePosition?.position > 0 &&
                    orderStatus !== 'ready' &&
                    orderStatus !== 'served' && (
                      <p className="mt-2 text-sm text-gray-500">
                        {orderResult.queuePosition.position}{' '}
                        {orderResult.queuePosition.position === 1 ? 'order' : 'orders'} ahead of you
                      </p>
                    )}
                </>
              ) : (
                <p className="text-sm font-medium text-gray-500">{orderDisplayNo(orderResult)}</p>
              )}
            </div>
          )}
          {isPendingApproval && (
            <>
              <h2 className="mb-1 text-xl font-semibold text-gray-900">Order submitted</h2>
              <p className="mb-4 text-sm font-medium text-gray-500">{orderDisplayNo(orderResult)}</p>
            </>
          )}

          {/* Push CTA: only when we have order and haven't already registered for this order */}
          {!isPendingApproval &&
            orderResult?._id &&
            restaurantId &&
            typeof onAskPush === 'function' &&
            (pushRegisteredForOrderId === orderResult._id ? (
              <p className="mb-4 text-sm font-medium text-green-700">You&apos;ll be notified when your order is ready.</p>
            ) : (
              <div className="mb-4 rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
                <p className="mb-2 text-sm text-gray-700">
                  Get notified when your {orderResult?.items?.[0]?.name ? `${orderResult.items[0].name} is` : 'order is'} ready — no need to keep checking.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof Notification !== 'undefined' && Notification.permission === 'denied' && typeof onShowRecovery === 'function') {
                      onShowRecovery();
                    } else {
                      onAskPush(orderResult._id, restaurantId);
                    }
                  }}
                  className="w-full rounded-lg bg-primary-600 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
                >
                  Notify me when ready
                </button>
              </div>
            ))}

          {/* Course wave timeline (Smart KOT Rail) */}
          {!isPendingApproval && waveProgress?.length > 0 && (
            <div className="mb-5">
              <div className="space-y-2">
                {waveProgress.map((wave, i) => {
                  const label = COURSE_LABELS[wave.courseOrder] || `Course ${wave.courseOrder}`;
                  const isServed = wave.status === 'served';
                  const isDoneCooking = wave.status === 'done_cooking';
                  const isActive = wave.status === 'active';
                  const isQueued = wave.status === 'queued';
                  return (
                    <div key={wave.courseOrder} className="flex items-center gap-3">
                      <div className="flex flex-col items-center">
                        <div
                          className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all duration-300 ${
                            isServed
                              ? 'bg-green-500 text-white'
                              : isDoneCooking
                                ? 'bg-blue-500 text-white'
                                : isActive
                                  ? 'bg-primary-500 text-white animate-pulse'
                                  : 'border-2 border-gray-300 bg-white text-gray-400'
                          }`}
                        >
                          {isServed ? '✓' : isDoneCooking ? '!' : i + 1}
                        </div>
                        {i < waveProgress.length - 1 && (
                          <div className={`mt-1 h-4 w-0.5 ${isServed ? 'bg-green-400' : 'bg-gray-200'}`} />
                        )}
                      </div>
                      <div className="flex-1">
                        <p className={`text-sm font-semibold ${isActive || isDoneCooking ? 'text-gray-900' : isServed ? 'text-green-700' : 'text-gray-400'}`}>
                          {label}
                        </p>
                        <p className={`text-xs ${isActive ? 'text-primary-600 font-medium' : isDoneCooking ? 'text-blue-600 font-medium' : isServed ? 'text-green-600' : 'text-gray-400'}`}>
                          {WAVE_STATUS_MSG[wave.status] || wave.status}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Legacy 4-step timeline */}
          {!isPendingApproval && (!waveProgress || waveProgress.length === 0) && (
            <div className="mb-5">
              <div className="flex items-center justify-between gap-1">
                {STEPS.map((step, i) => {
                  const isDone = currentStepIndex > i || (currentStepIndex === i && (effectiveStatus === 'served' || effectiveStatus === 'delivered'));
                  const isActive = currentStepIndex === i && !isDone;
                  const label = step === 'served' ? servedLabel : step.charAt(0).toUpperCase() + step.slice(1);
                  return (
                    <div key={step} className="flex flex-1 flex-col items-center">
                      <div className="flex w-full items-center">
                        {i > 0 && (
                          <div
                            className={`h-0.5 flex-1 ${currentStepIndex > i ? 'bg-primary-500' : 'bg-gray-200'}`}
                            aria-hidden
                          />
                        )}
                        <div
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                            isDone
                              ? 'bg-green-500 text-white'
                              : isActive
                                ? `bg-primary-500 text-white ${statusPulse ? 'animate-pulse' : ''}`
                                : 'border-2 border-gray-300 bg-white text-gray-400'
                          }`}
                        >
                          {isDone ? '✓' : i + 1}
                        </div>
                        {i < STEPS.length - 1 && (
                          <div
                            className={`h-0.5 flex-1 ${currentStepIndex > i ? 'bg-primary-500' : 'bg-gray-200'}`}
                            aria-hidden
                          />
                        )}
                      </div>
                      <span className={`mt-1 text-[10px] font-medium ${isActive ? 'text-primary-600' : isDone ? 'text-green-600' : 'text-gray-400'}`}>
                        {label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ETA with progress bar */}
          {etaMinNum != null && !served && !isPendingApproval && (
            <div className="mb-5 rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
              <p className="text-center text-lg font-semibold text-gray-900">Ready in ~{etaMinNum} min</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary-500 to-amber-400 transition-all duration-500 ease-out"
                  style={{ width: `${etaProgress}%` }}
                  aria-hidden
                />
              </div>
            </div>
          )}
          {isPendingApproval && (
            <p className="mb-5 text-sm text-gray-700">Order submitted — awaiting captain approval. You&apos;ll be notified once confirmed.</p>
          )}
          {/* flags.pwaGeofence (9 Teas #15): the order went through without the
              phone's location, so staff check the table before approving it. */}
          {orderResult?.locationCheck?.verdict === 'no_location' && !served && (
            <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left" role="status">
              <p className="text-sm font-semibold text-amber-900">Location not shared</p>
              <p className="mt-0.5 text-sm text-amber-800">Staff will confirm your order before it&apos;s prepared.</p>
            </div>
          )}
          {served && <p className="mb-5 text-sm text-gray-600">Thanks for dining with us.</p>}

          {quickAddItems.length > 0 && typeof onQuickAdd === 'function' && (
            <div className="mb-5">
              <h3 className="mb-3 text-sm font-semibold text-gray-900">While you wait…</h3>
              <div className="flex gap-3 overflow-x-auto pb-2">
                {quickAddItems.map((item) => (
                  <div
                    key={item._id}
                    className="flex w-[140px] shrink-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
                  >
                    <div className="aspect-[3/2] w-full bg-gray-100">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-orange-50 to-amber-50 text-2xl">🍽️</div>
                      )}
                    </div>
                    <div className="p-2">
                      <span className="line-clamp-2 text-sm font-medium text-gray-900">{item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}</span>
                      <div className="mt-1 flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-gray-700">₹{item.price}</span>
                        <button
                          type="button"
                          onClick={() => onQuickAdd(item)}
                          className="rounded-lg bg-primary-600 px-2 py-1 text-xs font-medium text-white active:scale-95"
                        >
                          ADD
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onOrderAgain}
              className="w-full rounded-xl bg-primary-600 py-3 font-semibold text-white"
            >
              Order more
            </button>
            {sessionOrderCount > 0 && !isCounter && (
              <button
                type="button"
                onClick={onViewBill}
                className="w-full rounded-xl border border-gray-300 py-3 font-medium text-gray-700"
              >
                View bill ({sessionOrderCount} order{sessionOrderCount !== 1 ? 's' : ''})
              </button>
            )}
          </div>
        </div>

        {served && !reviewSubmitted && !complaintView && (
          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h3 className="mb-4 text-lg font-semibold text-gray-900">How was your order?</h3>
            {feedbackError && <p className="mb-3 text-sm text-red-600">{feedbackError}</p>}
            <div className="space-y-4">
              {(orderResult.items || []).map((item, index) => (
                <div key={item.menuItemId || index} className="border-b border-gray-100 pb-4 last:border-0">
                  <p className="mb-2 font-medium text-gray-900">{item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}</p>
                  <div className="mb-1 flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStars(index, s)}
                        className={`rounded p-0.5 text-[28px] leading-none transition-transform duration-150 active:scale-125 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-1 ${
                          (dishRatings[index]?.stars ?? 0) >= s
                            ? 'text-amber-500 drop-shadow-sm'
                            : 'text-gray-300 hover:text-amber-300'
                        }`}
                        style={{ WebkitTapHighlightColor: 'transparent' }}
                        aria-label={`${s} stars`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                  <p className="mb-2 text-xs text-gray-500">
                    {dishRatings[index]?.stars ? ['😞', '🙁', '😐', '🙂', '🤩'][dishRatings[index].stars - 1] : '1★ 😞 … 5★ 🤩'}
                  </p>
                  <input
                    type="text"
                    placeholder="Tell us more..."
                    value={dishRatings[index]?.comment ?? ''}
                    onChange={(e) => setComment(index, e.target.value)}
                    className="w-full rounded-full border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm placeholder:text-gray-400 focus:border-primary-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-400"
                  />
                </div>
              ))}
              {orderResult.orderType === 'delivery' && (
                <div className="space-y-2 border-t border-gray-100 pt-3">
                  <p className="font-medium text-gray-900">Delivery</p>
                  {['speed', 'packaging', 'riderBehaviour'].map((key) => (
                    <div key={key}>
                      <span className="text-sm capitalize text-gray-600">
                        {key === 'riderBehaviour' ? 'Rider behaviour' : key}
                      </span>
                      <div className="flex gap-1">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setDeliveryRating((p) => ({ ...p, [key]: s }))}
                            className={`rounded p-1 text-sm ${
                              deliveryRating[key] === s ? 'text-amber-500' : 'text-gray-300 hover:text-amber-400'
                            }`}
                          >
                            ★
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <input
                    type="text"
                    placeholder="Delivery comment (optional)"
                    value={deliveryRating.comment}
                    onChange={(e) => setDeliveryRating((p) => ({ ...p, comment: e.target.value }))}
                    className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={handleSubmitReview}
                disabled={submittingReview}
                className="w-full rounded-full bg-primary-600 py-3 font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-50 hover:bg-primary-700"
              >
                {submittingReview ? 'Submitting…' : 'Share feedback'}
              </button>
              <button
                type="button"
                onClick={() => setComplaintView(true)}
                className="w-full rounded-lg border border-gray-300 py-2 font-medium text-gray-700"
              >
                Report a problem
              </button>
            </div>
          </div>
        )}

        {served && complaintView && !complaintSubmitted && (
          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h3 className="mb-4 text-lg font-semibold text-gray-900">Report a problem</h3>
            {feedbackError && <p className="mb-3 text-sm text-red-600">{feedbackError}</p>}
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Category</label>
                <select
                  value={complaintCategory}
                  onChange={(e) => setComplaintCategory(e.target.value)}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                >
                  <option value="">Select…</option>
                  {COMPLAINT_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Description</label>
                <textarea
                  value={complaintDescription}
                  onChange={(e) => setComplaintDescription(e.target.value)}
                  rows={3}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="What went wrong?"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Photos (optional)</label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoSelect}
                  disabled={uploadingPhoto || complaintPhotoUrls.length >= 4}
                  className="text-sm"
                />
                {complaintPhotoUrls.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {complaintPhotoUrls.map((url, i) => (
                      <div key={i} className="relative">
                        <img src={url} alt="" className="h-16 w-16 rounded object-cover" />
                        <button
                          type="button"
                          onClick={() => setComplaintPhotoUrls((p) => p.filter((_, j) => j !== i))}
                          className="absolute -right-1 -top-1 rounded-full bg-gray-800 px-1.5 py-0.5 text-xs text-white"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleSubmitComplaint}
                disabled={submittingComplaint}
                className="w-full rounded-lg bg-primary-600 py-2 font-medium text-white disabled:opacity-50"
              >
                {submittingComplaint ? 'Submitting…' : 'Submit complaint'}
              </button>
              <button
                type="button"
                onClick={() => setComplaintView(false)}
                className="w-full rounded-lg border border-gray-300 py-2 font-medium text-gray-700"
              >
                Back
              </button>
            </div>
          </div>
        )}

        {(reviewSubmitted || complaintSubmitted) && (
          <div className="rounded-xl border border-green-200 bg-green-50 p-5 text-green-800 success-pulse">
            <p className="font-medium">Thanks for your feedback.</p>
            {reviewSubmitted && !complaintSubmitted && (
              <button
                type="button"
                onClick={() => setComplaintView(true)}
                className="mt-2 text-sm font-medium underline"
              >
                Report a problem?
              </button>
            )}
            <button
              type="button"
              onClick={onFeedbackComplete}
              className="mt-3 w-full rounded-lg border border-green-300 bg-white py-2 font-medium text-green-800 hover:bg-green-50"
            >
              Order again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
