import Complaint from '../models/Complaint.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listComplaints(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { status } = req.query;
    const filter = { restaurantId };
    if (status) filter.status = status;
    const complaints = await Complaint.find(filter)
      .populate('orderId', 'orderNumber createdAt')
      .sort({ createdAt: -1 })
      .lean();
    res.json(complaints);
  } catch (err) {
    next(err);
  }
}

export async function updateComplaint(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { complaintId } = req.params;
    const { status, ownerResponse } = req.body;
    const update = {};
    if (status && ['investigating', 'resolved'].includes(status)) {
      update.status = status;
      if (status === 'resolved') update.resolvedAt = new Date();
    }
    if (ownerResponse !== undefined) {
      update.ownerResponse = String(ownerResponse).slice(0, 1000);
    }
    const complaint = await Complaint.findOneAndUpdate(
      { _id: complaintId, restaurantId },
      { $set: update },
      { new: true }
    )
      .populate('orderId', 'orderNumber createdAt')
      .lean();
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    res.json(complaint);
  } catch (err) {
    next(err);
  }
}
