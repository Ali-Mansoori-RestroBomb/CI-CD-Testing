import { useState } from 'react';
import { submitReview, submitComplaint, uploadPhoto } from '@/api.js';
import { COMPLAINT_CATEGORIES } from '@/constants/menu.js';

export default function OrderConfirmation({
  orderResult,
  orderStatus,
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

  const effectiveStatus = orderStatus ?? orderResult?.status;
  const etaMin = orderResult.estimatedTime != null ? Number(orderResult.estimatedTime) : null;
  const statusLabel =
    effectiveStatus === 'received'
      ? 'Received'
      : effectiveStatus === 'preparing'
        ? 'Preparing'
        : effectiveStatus === 'ready'
          ? 'Ready'
          : effectiveStatus === 'served' || effectiveStatus === 'delivered'
            ? 'Served'
            : effectiveStatus === 'pending_approval'
              ? 'Awaiting Captain Approval'
              : effectiveStatus === 'rejected'
                ? 'Order Declined'
                : effectiveStatus
                  ? String(effectiveStatus)
                  : null;
  const isPendingApproval = effectiveStatus === 'pending_approval';

  return (
    <div className="min-h-screen bg-gray-50 p-4">
      <div className="mx-auto max-w-md space-y-4">
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-1 text-xl font-semibold text-gray-900">
            {isPendingApproval ? 'Order submitted' : 'Order received'}
          </h2>
          <p className="mb-4 text-sm font-medium text-gray-500">#{orderResult.orderNumber}</p>

          <div className="mb-5 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3">
            {statusLabel && (
              <span className="inline-block rounded-full bg-primary-100 px-2.5 py-0.5 text-xs font-medium capitalize text-primary-800">
                {statusLabel}
              </span>
            )}
            {isPendingApproval && (
              <p className="mt-2 text-sm text-gray-700">Order submitted — awaiting captain approval. You&apos;ll be notified once confirmed.</p>
            )}
            {etaMin != null && !served && !isPendingApproval && (
              <p className="mt-2 text-lg font-semibold text-gray-900">Ready in ~{etaMin} min</p>
            )}
            {served && <p className="mt-2 text-sm text-gray-600">Thanks for dining with us.</p>}
          </div>

          {quickAddItems.length > 0 && typeof onQuickAdd === 'function' && (
            <div className="mb-5">
              <h3 className="mb-3 text-sm font-semibold text-gray-900">Quick add</h3>
              <p className="mb-3 text-xs text-gray-500">Add something else? (Roti, Chaas, …)</p>
              <div className="flex gap-3 overflow-x-auto pb-2">
                {quickAddItems.map((item) => (
                  <div
                    key={item._id}
                    className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
                  >
                    {item.imageUrl && (
                      <img src={item.imageUrl} alt="" className="mb-2 h-14 w-14 rounded-lg object-cover" />
                    )}
                    <span className="text-sm font-medium text-gray-900">{item.name}</span>
                    <span className="text-xs text-gray-600">₹{item.price}</span>
                    <button
                      type="button"
                      onClick={() => onQuickAdd(item)}
                      className="mt-2 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-medium text-white"
                    >
                      Add
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onOrderAgain}
              className="w-full rounded-lg bg-primary-600 py-3 font-medium text-white"
            >
              Order more
            </button>
            {sessionOrderCount > 0 && (
              <button
                type="button"
                onClick={onViewBill}
                className="w-full rounded-lg border border-gray-300 py-3 font-medium text-gray-700"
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
                <div key={item.menuItemId || index} className="border-b border-gray-100 pb-3">
                  <p className="mb-1 font-medium text-gray-900">{item.name}</p>
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStars(index, s)}
                        className={`rounded p-1 text-lg ${
                          dishRatings[index]?.stars === s ? 'text-amber-500' : 'text-gray-300 hover:text-amber-400'
                        }`}
                        aria-label={`${s} stars`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    placeholder="Comment (optional)"
                    value={dishRatings[index]?.comment ?? ''}
                    onChange={(e) => setComment(index, e.target.value)}
                    className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm"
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
                className="w-full rounded-lg bg-primary-600 py-2 font-medium text-white disabled:opacity-50"
              >
                {submittingReview ? 'Submitting…' : 'Submit review'}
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
          <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-800">
            <p>Thanks for your feedback.</p>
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
