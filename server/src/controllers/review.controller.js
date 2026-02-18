import Review from '../models/Review.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listReviews(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { status, dateFrom, dateTo } = req.query;
    const filter = { restaurantId };
    if (status) filter.status = status;
    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
      if (dateTo) filter.createdAt.$lte = new Date(dateTo);
    }
    const reviews = await Review.find(filter)
      .populate('orderId', 'orderNumber createdAt')
      .sort({ createdAt: -1 })
      .lean();
    res.json(reviews);
  } catch (err) {
    next(err);
  }
}

export async function updateReview(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { reviewId } = req.params;
    const { status, ownerReply } = req.body;
    const update = {};
    if (status && ['approved', 'hidden'].includes(status)) update.status = status;
    if (ownerReply !== undefined) {
      update.ownerReply = String(ownerReply).slice(0, 500);
      update.ownerRepliedAt = new Date();
    }
    const review = await Review.findOneAndUpdate(
      { _id: reviewId, restaurantId },
      { $set: update },
      { new: true }
    )
      .populate('orderId', 'orderNumber createdAt')
      .lean();
    if (!review) return res.status(404).json({ error: 'Review not found' });
    res.json(review);
  } catch (err) {
    next(err);
  }
}
