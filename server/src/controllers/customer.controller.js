import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import LoyaltyTransaction from '../models/LoyaltyTransaction.js';
import { adjustLoyaltyPoints } from '../services/loyalty.service.js';
import { isValidPhone, normalizePhone } from '../utils/phone.js';

/**
 * GET /restaurants/:restaurantId/customers/by-phone?phone=...
 * Lightweight recognition for the POS/settle capture: returns the existing customer
 * (name + loyalty) for a valid mobile, matched on the trailing 10 digits so stored
 * "+91…" / bare numbers both hit. Order-taking staff (incl. supervisor) may call it.
 */
export async function lookupByPhone(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const raw = String(req.query.phone || '').trim();
    if (!isValidPhone(raw)) return res.json({ found: false });
    const ten = normalizePhone(raw);
    const cust = await Customer.findOne({ restaurantId, phone: { $regex: `${ten}$` } })
      .select('name phone loyaltyPoints totalOrders')
      .lean();
    if (!cust) return res.json({ found: false });
    res.json({ found: true, name: cust.name || '', phone: cust.phone || ten, loyaltyPoints: cust.loyaltyPoints ?? 0, totalOrders: cust.totalOrders ?? 0 });
  } catch (err) { next(err); }
}

/**
 * GET /restaurants/:restaurantId/customers/search?q=...
 * Type-ahead for the POS customer capture — matches partial name OR phone, most-recent
 * first, max 8. Order-taking staff (incl. supervisor) may call it.
 */
export async function searchCustomers(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ items: [] });
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(esc, 'i');
    const rows = await Customer.find({ restaurantId, $or: [{ name: re }, { phone: re }] })
      .sort({ lastSeenAt: -1 })
      .limit(8)
      .select('name phone loyaltyPoints totalOrders')
      .lean();
    res.json({ items: rows.map((c) => ({ name: c.name || '', phone: c.phone || '', loyaltyPoints: c.loyaltyPoints ?? 0, totalOrders: c.totalOrders ?? 0 })) });
  } catch (err) { next(err); }
}

function computeSegment(customer) {
  if (!customer.lastSeenAt || (Date.now() - new Date(customer.lastSeenAt).getTime()) > 60 * 24 * 60 * 60 * 1000) return 'churned';
  if (customer.orderCount >= 6) return 'vip';
  if (customer.orderCount >= 2) return 'regular';
  return 'new';
}

const SEGMENT_FILTERS = {
  new: (q) => { q.orderCount = 1; },
  regular: (q) => { q.orderCount = { $gte: 2, $lte: 5 }; },
  vip: (q) => { q.orderCount = { $gte: 6 }; },
  churned: (q) => { q.lastSeenAt = { $lt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) }; },
};

export async function listCustomers(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const { page = 1, limit = 25, search, sort = 'lastSeenAt', order = 'desc', segment, tag } = req.query;

    const filter = { restaurantId };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      filter.$or = [{ name: re }, { phone: re }];
    }

    if (segment && SEGMENT_FILTERS[segment]) {
      SEGMENT_FILTERS[segment](filter);
    }

    if (tag) {
      filter.tags = tag;
    }

    const parsedLimit = Math.min(Number(limit) || 25, 100);
    const skip = (Math.max(Number(page) || 1, 1) - 1) * parsedLimit;
    const sortDir = order === 'asc' ? 1 : -1;
    const allowedSorts = ['lastSeenAt', 'orderCount', 'totalSpend', 'name', 'firstSeenAt'];
    const sortField = allowedSorts.includes(sort) ? sort : 'lastSeenAt';

    const [customers, total] = await Promise.all([
      Customer.find(filter).sort({ [sortField]: sortDir }).skip(skip).limit(parsedLimit).lean(),
      Customer.countDocuments(filter),
    ]);

    const enriched = customers.map((c) => ({ ...c, segment: computeSegment(c) }));

    // Compute summary counts
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const churned60 = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    const [totalAll, newThisMonth, vipCount, churnedCount] = await Promise.all([
      Customer.countDocuments({ restaurantId }),
      Customer.countDocuments({ restaurantId, firstSeenAt: { $gte: monthStart } }),
      Customer.countDocuments({ restaurantId, orderCount: { $gte: 6 } }),
      Customer.countDocuments({ restaurantId, lastSeenAt: { $lt: churned60 } }),
    ]);

    res.json({
      customers: enriched,
      total,
      page: Math.floor(skip / parsedLimit) + 1,
      pages: Math.ceil(total / parsedLimit),
      summary: { total: totalAll, newThisMonth, vip: vipCount, churned: churnedCount },
    });
  } catch (err) {
    next(err);
  }
}

export async function getCustomerDetail(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;

    const customer = await Customer.findOne({ _id: customerId, restaurantId }).lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const orders = await Order.find({ customerId, restaurantId })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('orderNumber tokenNumber orderType tableNumber status total items createdAt paymentMethod')
      .lean();

    // Favorite items: top 5 by frequency across all orders
    const itemFreq = {};
    const allOrders = await Order.find({ customerId, restaurantId, status: { $in: ['received', 'preparing', 'ready', 'served', 'delivered'] } })
      .select('items')
      .lean();
    for (const o of allOrders) {
      for (const item of (o.items || [])) {
        const key = item.name;
        if (!itemFreq[key]) itemFreq[key] = { name: key, count: 0 };
        itemFreq[key].count += item.quantity || 1;
      }
    }
    const favoriteItems = Object.values(itemFreq).sort((a, b) => b.count - a.count).slice(0, 5);

    const totalSpend = allOrders.reduce((sum, o) => sum + (o.items || []).reduce((s, it) => s + (it.price || 0) * (it.quantity || 1), 0), 0);
    const avgOrderValue = customer.orderCount ? Math.round(totalSpend / customer.orderCount) : 0;
    const daysSinceLastVisit = customer.lastSeenAt
      ? Math.floor((Date.now() - new Date(customer.lastSeenAt).getTime()) / (24 * 60 * 60 * 1000))
      : null;

    res.json({
      customer: { ...customer, segment: computeSegment(customer) },
      orders,
      favoriteItems,
      stats: {
        totalOrders: customer.orderCount,
        totalSpend: customer.totalSpend || totalSpend,
        avgOrderValue,
        daysSinceLastVisit,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateCustomer(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;
    const { tags } = req.body;

    const customer = await Customer.findOneAndUpdate(
      { _id: customerId, restaurantId },
      { $set: { tags: tags || [] } },
      { new: true }
    ).lean();

    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    res.json({ ...customer, segment: computeSegment(customer) });
  } catch (err) {
    next(err);
  }
}

export async function addCustomerNote(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const customer = await Customer.findOneAndUpdate(
      { _id: customerId, restaurantId },
      {
        $push: {
          notes: {
            body: body.trim(),
            addedBy: req.user.id,
            addedByName: req.user.name || req.user.email,
            timestamp: new Date(),
          },
        },
      },
      { new: true }
    ).lean();

    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    res.json({ ...customer, segment: computeSegment(customer) });
  } catch (err) {
    next(err);
  }
}

export async function exportCustomers(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const customers = await Customer.find({ restaurantId }).sort({ lastSeenAt: -1 }).lean();

    const header = 'Name,Phone,Orders,Total Spend,Last Visit,Segment,Tags\n';
    const rows = customers.map((c) => {
      const seg = computeSegment(c);
      const lastVisit = c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleDateString('en-IN') : '';
      const tags = (c.tags || []).join('; ');
      return `"${(c.name || '').replace(/"/g, '""')}","${c.phone}",${c.orderCount},${c.totalSpend || 0},"${lastVisit}","${seg}","${tags}"`;
    }).join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=customers.csv');
    res.send(header + rows);
  } catch (err) {
    next(err);
  }
}

export async function getCustomerLoyalty(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;

    const customer = await Customer.findOne({ _id: customerId, restaurantId }).lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const transactions = await LoyaltyTransaction.find({ restaurantId, customerId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.json({ balance: customer.loyaltyPoints, transactions });
  } catch (err) {
    next(err);
  }
}

export async function adjustCustomerLoyalty(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;
    const { points, note } = req.body;

    const customer = await Customer.findOne({ _id: customerId, restaurantId }).lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    let balance;
    try {
      balance = await adjustLoyaltyPoints({
        restaurantId,
        customer,
        points,
        note,
        performedBy: {
          userId: req.user.id,
          name: req.user.name,
          role: req.user.role,
        },
      });
    } catch (serviceErr) {
      if (serviceErr.status === 400) {
        return res.status(400).json({ error: serviceErr.message });
      }
      return next(serviceErr);
    }

    return res.json({ balance });
  } catch (err) {
    next(err);
  }
}
