import Complaint from '../models/Complaint.js';
import Lead from '../models/Lead.js';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { isEmailConfigured, sendRestaurantOwnerCredentials } from '../services/email.service.js';

function slugify(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

async function ensureUniqueSlug(baseSlug, excludeId = null) {
  let slug = baseSlug;
  let n = 0;
  const filter = { slug };
  if (excludeId) filter._id = { $ne: excludeId };
  while (await Restaurant.findOne(filter)) {
    n += 1;
    slug = `${baseSlug}-${n}`;
    filter.slug = slug;
  }
  return slug;
}

export async function listComplaints(req, res, next) {
  try {
    const { escalated, autoFlagged } = req.query;
    const filter = {};
    if (escalated === 'true') filter.status = 'escalated';
    if (autoFlagged === 'true') filter.autoFlagged = true;
    if (Object.keys(filter).length === 0) {
      filter.$or = [{ status: 'escalated' }, { autoFlagged: true }];
    }
    const complaints = await Complaint.find(filter)
      .populate('orderId', 'orderNumber createdAt')
      .populate('restaurantId', 'name')
      .sort({ createdAt: -1 })
      .lean();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const recent = complaints.filter((c) => new Date(c.createdAt) >= sevenDaysAgo);
    const key = (c) => `${(c.restaurantId?._id ?? c.restaurantId)?.toString?.() || c.restaurantId}:${c.category || ''}`;
    const countByKey = {};
    recent.forEach((c) => {
      const k = key(c);
      countByKey[k] = (countByKey[k] || 0) + 1;
    });
    const out = complaints.map((c) => ({
      ...c,
      pattern: (countByKey[key(c)] || 0) >= 3,
    }));
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function updateComplaint(req, res, next) {
  try {
    const { id } = req.params;
    const { adminNotes, status } = req.body;
    const update = {};
    if (adminNotes !== undefined) update.adminNotes = String(adminNotes).slice(0, 1000);
    if (status && ['open', 'investigating', 'resolved', 'escalated'].includes(status)) {
      update.status = status;
      if (status === 'resolved') update.resolvedAt = new Date();
    }
    const complaint = await Complaint.findByIdAndUpdate(id, { $set: update }, { new: true })
      .populate('orderId', 'orderNumber createdAt')
      .populate('restaurantId', 'name')
      .lean();
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    res.json(complaint);
  } catch (err) {
    next(err);
  }
}

export async function listLeads(req, res, next) {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;
    const leads = await Lead.find(filter).sort({ createdAt: -1 }).lean();
    res.json(leads);
  } catch (err) {
    next(err);
  }
}

export async function updateLead(req, res, next) {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    const update = {};
    if (status !== undefined) update.status = String(status).slice(0, 50);
    if (notes !== undefined) update.notes = String(notes).slice(0, 500);
    const lead = await Lead.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) {
    next(err);
  }
}

export async function listRestaurants(req, res, next) {
  try {
    const restaurants = await Restaurant.find()
      .select('name owner.email owner.phone city plan.tier plan.billingInterval plan.isActive plan.activatedAt plan.currentPeriodEndsAt plan.trialEndsAt plan.trialTableLimit isSuspended warningCount lastWarningAt createdAt')
      .sort({ createdAt: -1 })
      .lean();
    const ids = restaurants.map((r) => r._id);
    const [complaintCounts, orderCounts] = await Promise.all([
      Complaint.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { restaurantId: { $in: ids }, status: { $in: ['served', 'delivered'] } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
    ]);
    const complaintByRest = Object.fromEntries(complaintCounts.map((c) => [c._id.toString(), c.count]));
    const orderByRest = Object.fromEntries(orderCounts.map((o) => [o._id.toString(), o.count]));
    const out = restaurants.map((r) => {
      const rid = r._id.toString();
      const orders = orderByRest[rid] || 0;
      const complaints = complaintByRest[rid] || 0;
      const complaintScore = orders > 0 ? Math.round((complaints / orders) * 1000) / 10 : 0;
      return {
        ...r,
        complaintScore,
        complaintScoreFlag: complaintScore > 5,
      };
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
}

function computePeriodEndFromBillingInterval(billingInterval) {
  const now = new Date();
  if (billingInterval === 'yearly') {
    const end = new Date(now);
    end.setFullYear(end.getFullYear() + 1);
    return end;
  }
  const end = new Date(now);
  end.setMonth(end.getMonth() + 1);
  return end;
}

export async function updateRestaurant(req, res, next) {
  try {
    const { id } = req.params;
    const { planTier, planBillingInterval, planActive, suspend, trialDays, currentPeriodEndsAt: bodyPeriodEnd } = req.body;
    const update = {};
    if (planTier !== undefined && ['starter', 'growth', 'pro', 'enterprise'].includes(planTier)) {
      update['plan.tier'] = planTier;
    }
    if (planBillingInterval !== undefined && ['monthly', 'yearly'].includes(planBillingInterval)) {
      update['plan.billingInterval'] = planBillingInterval;
    }
    if (planActive === true) {
      update['plan.isActive'] = true;
      update['plan.activatedAt'] = new Date();
      update['plan.activatedBy'] = req.user?.email || req.user?.id?.toString() || 'superadmin';
      if (bodyPeriodEnd != null && bodyPeriodEnd !== '') {
        const parsed = new Date(bodyPeriodEnd);
        if (!Number.isNaN(parsed.getTime())) update['plan.currentPeriodEndsAt'] = parsed;
      } else {
        const interval = update['plan.billingInterval'] ?? (await Restaurant.findById(id).select('plan.billingInterval').lean())?.plan?.billingInterval ?? 'monthly';
        update['plan.currentPeriodEndsAt'] = computePeriodEndFromBillingInterval(interval);
      }
    }
    if (planActive === false) {
      update['plan.isActive'] = false;
    }
    if (bodyPeriodEnd != null && bodyPeriodEnd !== '' && planActive !== true) {
      const parsed = new Date(bodyPeriodEnd);
      if (!Number.isNaN(parsed.getTime())) update['plan.currentPeriodEndsAt'] = parsed;
    }
    if (trialDays !== undefined) {
      const days = Number(trialDays);
      if (days > 0) {
        const endsAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
        update['plan.trialEndsAt'] = endsAt;
        update['plan.trialTableLimit'] = 2;
      } else {
        update['plan.trialEndsAt'] = null;
        update['plan.trialTableLimit'] = null;
      }
    }
    if (suspend === true) {
      update.isSuspended = true;
      update.suspendedAt = new Date();
    }
    if (suspend === false) {
      update.isSuspended = false;
      update.suspendedAt = null;
    }
    const restaurant = await Restaurant.findByIdAndUpdate(id, { $set: update }, { new: true })
      .select('name owner.email owner.phone city plan.tier plan.billingInterval plan.isActive plan.activatedAt plan.currentPeriodEndsAt plan.trialEndsAt plan.trialTableLimit isSuspended warningCount lastWarningAt')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function issueWarning(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const newCount = (restaurant.warningCount || 0) + 1;
    const update = {
      warningCount: newCount,
      lastWarningAt: new Date(),
    };
    if (newCount >= 3) {
      update.isSuspended = true;
      update.suspendedAt = new Date();
    }
    const updated = await Restaurant.findByIdAndUpdate(id, { $set: update }, { new: true })
      .select('name owner.email owner.phone city plan.tier plan.billingInterval plan.isActive plan.activatedAt plan.currentPeriodEndsAt plan.trialEndsAt plan.trialTableLimit isSuspended warningCount lastWarningAt')
      .lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

export async function createRestaurant(req, res, next) {
  try {
    const { owner, restaurant: rest } = req.body;
    if (!owner || !rest) {
      return res.status(400).json({ error: 'owner and restaurant objects required' });
    }
    const { name: ownerName, email, phone, password: providedPassword } = owner;
    const { name: restaurantName, city, address, planTier: restPlanTier, billingInterval: restBillingInterval, trialDays: restTrialDays } = rest;
    if (!ownerName || !email || !phone || !restaurantName) {
      return res.status(400).json({
        error: 'owner.name, owner.email, owner.phone, restaurant.name required',
      });
    }
    const existing = await Restaurant.findOne({ 'owner.email': email });
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const plainPassword = providedPassword && String(providedPassword).trim()
      ? String(providedPassword).trim()
      : generateSecurePassword();
    const passwordHash = await hashPassword(plainPassword);

    const baseSlug = slugify(restaurantName) || 'restaurant';
    const slug = await ensureUniqueSlug(baseSlug);
    const planTier = ['starter', 'growth', 'pro', 'enterprise'].includes(restPlanTier) ? restPlanTier : 'starter';
    const billingInterval = ['monthly', 'yearly'].includes(restBillingInterval) ? restBillingInterval : 'monthly';
    const plan = { tier: planTier, billingInterval, isActive: false };
    const trialDays = Number(restTrialDays);
    if (trialDays > 0) {
      plan.trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
      plan.trialTableLimit = 2;
    }
    const restaurant = await Restaurant.create({
      name: restaurantName,
      slug,
      owner: { name: ownerName, email, phone, passwordHash },
      city: city || undefined,
      address: address || undefined,
      plan,
    });

    let emailSent = false;
    if (isEmailConfigured()) {
      try {
        const base = process.env.LOGIN_URL || (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
        const loginUrl = base ? `${base}/login` : 'http://localhost:5173/login';
        await sendRestaurantOwnerCredentials({
          to: email,
          ownerName,
          restaurantName,
          password: plainPassword,
          loginUrl: loginUrl || undefined,
        });
        emailSent = true;
      } catch (emailErr) {
        console.error('[createRestaurant] Email send failed:', emailErr.message);
      }
    }

    const out = restaurant.toObject();
    delete out.owner.passwordHash;
    out.owner = { ...out.owner, email: restaurant.owner.email };

    const message = emailSent
      ? `Restaurant created. Login credentials have been sent to ${email}.`
      : 'Restaurant created. Could not send email; please share the credentials with the owner manually or check SMTP configuration.';

    const payload = {
      restaurant: out,
      message,
      emailSent,
    };
    if (!emailSent && plainPassword) {
      payload.temporaryPassword = plainPassword;
    }
    res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
}
