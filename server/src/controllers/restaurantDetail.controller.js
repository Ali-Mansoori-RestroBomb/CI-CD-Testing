// server/src/controllers/restaurantDetail.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import Staff from '../models/Staff.js';
import Complaint from '../models/Complaint.js';
import AuditLog from '../models/AuditLog.js';

/** GET /superadmin/restaurants/:id/detail — full restaurant overview */
export async function getRestaurantDetail(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id)
      .select('-owner.passwordHash -owner.otp -owner.resetOtp -owner.otpCode -owner.otpExpiresAt -owner.otpAttempts -owner.otpLockedUntil')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const [orderCount, menuCount, tableCount, staffCount, complaintCount, recentOrders] = await Promise.all([
      Order.countDocuments({ restaurantId: id, status: { $in: ['served', 'delivered'] } }),
      MenuItem.countDocuments({ restaurantId: id }),
      Table.countDocuments({ restaurantId: id }),
      Staff.countDocuments({ restaurantId: id }),
      Complaint.countDocuments({ restaurantId: id }),
      Order.find({ restaurantId: id })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('orderNumber status total createdAt payment.status')
        .lean(),
    ]);

    const revenue = await Order.aggregate([
      { $match: { restaurantId: restaurant._id, status: { $in: ['served', 'delivered'] } } },
      { $group: { _id: null, total: { $sum: '$total' } } },
    ]);

    res.json({
      restaurant,
      stats: {
        totalOrders: orderCount,
        totalRevenue: revenue[0]?.total || 0,
        menuItems: menuCount,
        tables: tableCount,
        staff: staffCount,
        complaints: complaintCount,
      },
      recentOrders,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/restaurants/:id/timeline — activity timeline + audit log entries */
export async function getRestaurantTimeline(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('activityTimeline').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // Get audit log entries for this restaurant
    const auditEntries = await AuditLog.find({ targetId: id, targetType: 'restaurant' })
      .sort({ timestamp: -1 })
      .limit(50)
      .lean();

    // Merge timeline + audit entries, sort by timestamp desc
    const timeline = [
      ...(restaurant.activityTimeline || []).map((e) => ({ ...e, source: 'timeline' })),
      ...auditEntries.map((e) => ({
        type: 'audit',
        description: `${e.adminName}: ${e.action}`,
        adminId: e.adminId,
        adminName: e.adminName,
        timestamp: e.timestamp,
        details: e.details,
        source: 'audit',
      })),
    ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    res.json(timeline.slice(0, 50));
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/restaurants/:id/notes — add internal note */
export async function addInternalNote(req, res, next) {
  try {
    const { id } = req.params;
    const { body } = req.body;
    if (!body || !String(body).trim()) {
      return res.status(400).json({ error: 'Note body is required' });
    }

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const restaurant = await Restaurant.findByIdAndUpdate(
      id,
      { $push: { internalNotes: { $each: [note], $slice: -100 } } },
      { new: true }
    ).select('internalNotes').lean();

    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    await req.audit('restaurant.add_note', 'restaurant', 'restaurant', id, null, {
      after: { notePreview: note.body.slice(0, 80) },
    });

    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/restaurants/:id/notes — list internal notes */
export async function getInternalNotes(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('internalNotes').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const notes = (restaurant.internalNotes || []).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    res.json(notes);
  } catch (err) {
    next(err);
  }
}
