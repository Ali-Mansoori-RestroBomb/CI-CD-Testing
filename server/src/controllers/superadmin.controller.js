import Complaint from '../models/Complaint.js';
import Lead from '../models/Lead.js';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { isEmailConfigured, sendRestaurantOwnerCredentials } from '../services/email.service.js';
import { PLAN_FEATURES, applySegmentTemplate, isPlanTemplateAllowedForSegment } from '../config/plans.js';
import { generateDynoToken } from '../utils/dynoToken.js';
import { deriveServiceModel, serviceModelForMode, SERVICE_MODEL_MODES } from '../utils/serviceModel.js';
import { prerenderMenuInBackground } from '../services/voice/draft/prerender.instance.js';
import { parsePagination, paginated } from '../utils/pagination.js';

const ALLOWED_FEATURE_KEYS = Object.keys(PLAN_FEATURES.starter);
const VALID_TIERS = ['starter', 'growth', 'pro', 'enterprise', 'custom', 'marketing'];
const SEGMENT_ENUM = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'];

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
    const { segment, status, tier, healthRange, search, includeTestStores } = req.query;
    const filter = {};

    // Exclude test stores by default
    if (includeTestStores !== 'true') {
      filter.isTestStore = { $ne: true };
    }

    if (segment && segment !== 'all') filter.segment = segment;

    if (tier && tier !== 'all') filter['plan.tier'] = tier;

    if (status && status !== 'all') {
      switch (status) {
        case 'trial':
          filter['plan.isActive'] = { $ne: true };
          filter['plan.trialEndsAt'] = { $ne: null };
          filter.isSuspended = { $ne: true };
          break;
        case 'active':
          filter['plan.isActive'] = true;
          filter.isSuspended = { $ne: true };
          break;
        case 'overdue':
          filter.paymentStatus = 'overdue';
          break;
        case 'suspended':
          filter.isSuspended = true;
          break;
        case 'test':
          filter.isTestStore = true;
          break;
      }
    }

    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { name: re },
        { 'owner.email': re },
        { 'owner.phone': re },
        { slug: re },
      ];
    }

    // healthScore is a plain Number field (default null); $lt/$gte on it already exclude
    // both null and missing values in MongoDB, matching the `!= null` guard the old
    // post-query JS filter used to enforce — verified empirically against mongodb-memory-server.
    if (healthRange === 'red') filter.healthScore = { $lt: 40 };
    else if (healthRange === 'yellow') filter.healthScore = { $gte: 40, $lt: 70 };
    else if (healthRange === 'green') filter.healthScore = { $gte: 70 };

    const { page, limit, skip, sort } = parsePagination(req.query);

    const [total, restaurants] = await Promise.all([
      Restaurant.countDocuments(filter),
      Restaurant.find(filter)
        .select('name slug owner.name owner.email owner.phone city segment plan isTestStore isSuspended suspendedAt warningCount lastWarningAt healthScore paymentStatus ownerLastLoginAt createdAt onboarding.source onboarding.firstOwnerLoginAt')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    // Complaint + order counts for complaint score — bounded to this page's ids
    const ids = restaurants.map((r) => r._id);
    const [complaintCounts, orderCounts, lastOrderDates] = await Promise.all([
      Complaint.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { restaurantId: { $in: ids }, status: { $in: ['served', 'delivered'] } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$restaurantId', lastOrder: { $first: '$createdAt' } } },
      ]),
    ]);

    const complaintByRest = Object.fromEntries(complaintCounts.map((c) => [c._id.toString(), c.count]));
    const orderByRest = Object.fromEntries(orderCounts.map((o) => [o._id.toString(), o.count]));
    const lastOrderByRest = Object.fromEntries(lastOrderDates.map((o) => [o._id.toString(), o.lastOrder]));

    const out = restaurants.map((r) => {
      const rid = r._id.toString();
      const orders = orderByRest[rid] || 0;
      const complaints = complaintByRest[rid] || 0;
      const complaintScore = orders > 0 ? Math.round((complaints / orders) * 1000) / 10 : 0;
      return {
        ...r,
        complaintScore,
        complaintScoreFlag: complaintScore > 5,
        totalOrders: orders,
        lastOrderAt: lastOrderByRest[rid] || null,
      };
    });

    res.json(paginated(out, total, { page, limit }));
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
    const { planTier, planBillingInterval, planActive, suspend, trialDays, currentPeriodEndsAt: bodyPeriodEnd, segment: bodySegment } = req.body;
    const update = {};
    if (bodySegment !== undefined) {
      update.segment = bodySegment && SEGMENT_ENUM.includes(bodySegment) ? bodySegment : null;
    }
    if (req.body.serviceModelMode !== undefined && SERVICE_MODEL_MODES.includes(req.body.serviceModelMode)) {
      update['settings.serviceModel.mode'] = req.body.serviceModelMode;
    }
    if (planTier !== undefined && VALID_TIERS.includes(planTier)) {
      update['plan.tier'] = planTier;
    }
    // Handle whitelisted flags
    const FLAG_WHITELIST = ['spotMapOrdering', 'spotMapAreaSections', 'spotMapTakeawayBelow', 'spotMapShortLabels', 'spotMapLargeTiles', 'openItems', 'unifiedInventory', 'unifiedInventoryPage', 'posVoiceSpine', 'posVoiceServerDraft', 'posVoiceKitchenQueue'];
    if (req.body.flags && typeof req.body.flags === 'object') {
      for (const key of Object.keys(req.body.flags)) {
        if (FLAG_WHITELIST.includes(key) && typeof req.body.flags[key] === 'boolean') {
          update[`flags.${key}`] = req.body.flags[key];
        }
      }
    }
    let resolvedOverrides = {};
    const planTemplateKey = req.body.planTemplateKey;
    if (planTemplateKey && typeof planTemplateKey === 'string') {
      const template = applySegmentTemplate(planTemplateKey.trim());
      if (template) {
        update['plan.tier'] = template.tier;
        update['plan.planTemplateKey'] = planTemplateKey.trim();
        resolvedOverrides = { ...(template.featureOverrides || {}) };
        if (template.label) update['plan.customLabel'] = template.label;
        if (template.monthlyPrice != null) update['plan.customMonthlyPrice'] = template.monthlyPrice;
      }
    } else if (bodySegment === 'cloud_kitchen') {
      const template = applySegmentTemplate('cloud_starter');
      if (template) {
        update['plan.tier'] = template.tier;
        update['plan.planTemplateKey'] = 'cloud_starter';
        resolvedOverrides = { ...(template.featureOverrides || {}) };
      }
      update['settings.deliveryEnabled'] = true;
    }
    if (req.body.featureOverrides !== undefined && typeof req.body.featureOverrides === 'object') {
      for (const key of Object.keys(req.body.featureOverrides)) {
        if (!ALLOWED_FEATURE_KEYS.includes(key)) continue;
        const v = req.body.featureOverrides[key];
        if ((key === 'tableLimit' || key === 'orderLimit') && (typeof v === 'number' || v === null)) resolvedOverrides[key] = v;
        else if (typeof v === 'boolean') resolvedOverrides[key] = v;
      }
    }
    if (Object.keys(resolvedOverrides).length > 0) {
      update['plan.featureOverrides'] = resolvedOverrides;
    }
    if (req.body.customMonthlyPrice !== undefined) {
      update['plan.customMonthlyPrice'] = req.body.customMonthlyPrice == null || req.body.customMonthlyPrice === '' ? null : Number(req.body.customMonthlyPrice);
    }
    if (req.body.customLabel !== undefined) {
      update['plan.customLabel'] = req.body.customLabel == null || String(req.body.customLabel).trim() === '' ? null : String(req.body.customLabel).trim().slice(0, 120);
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
      .select('name owner.email owner.phone city segment plan.tier plan.billingInterval plan.isActive plan.activatedAt plan.currentPeriodEndsAt plan.trialEndsAt plan.trialTableLimit plan.featureOverrides plan.customLabel plan.customMonthlyPrice isSuspended warningCount lastWarningAt')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    // Chotu (F5, #173): switching a store onto the server draft renders its menu's
    // dish names now, so the first ack of the first service is not a Bulbul wait.
    if (update['flags.posVoiceServerDraft'] === true) prerenderMenuInBackground(id);
    res.json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function issueWarning(req, res, next) {
  try {
    const { id } = req.params;
    const { reason, graceDays } = req.body;
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Warning reason is required' });
    }

    const restaurant = await Restaurant.findById(id);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    restaurant.warningCount = (restaurant.warningCount || 0) + 1;
    restaurant.lastWarningAt = new Date();

    // Push to activity timeline (capped at 50)
    const timelineEntry = {
      type: 'warning',
      description: `Warning #${restaurant.warningCount}: ${String(reason).trim().slice(0, 200)}`,
      adminId: req.user?.id,
      adminName: req.user?.displayName || req.user?.email || 'Admin',
      timestamp: new Date(),
      details: { reason: String(reason).trim(), warningNumber: restaurant.warningCount },
    };

    // Auto-suspend on 3rd warning
    if (restaurant.warningCount >= 3) {
      restaurant.isSuspended = true;
      restaurant.suspendedAt = new Date();
      timelineEntry.description += ' — AUTO-SUSPENDED';
    } else if (graceDays && Number(graceDays) > 0) {
      // Grace period: schedule suspension
      restaurant.scheduledSuspensionAt = new Date(Date.now() + Number(graceDays) * 24 * 60 * 60 * 1000);
      timelineEntry.description += ` (grace: ${graceDays} days)`;
    }

    await Restaurant.updateOne(
      { _id: restaurant._id },
      {
        $set: {
          warningCount: restaurant.warningCount,
          lastWarningAt: restaurant.lastWarningAt,
          isSuspended: restaurant.isSuspended,
          suspendedAt: restaurant.suspendedAt,
          scheduledSuspensionAt: restaurant.scheduledSuspensionAt,
        },
        $push: {
          activityTimeline: { $each: [timelineEntry], $slice: -50 },
        },
      }
    );

    await req.audit('restaurant.warn', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      after: { reason, warningCount: restaurant.warningCount, suspended: restaurant.isSuspended },
    });

    res.json({
      warningCount: restaurant.warningCount,
      isSuspended: restaurant.isSuspended,
      scheduledSuspensionAt: restaurant.scheduledSuspensionAt,
    });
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
    const {
      name: restaurantName,
      city,
      address,
      addressLine2,
      state,
      stateCode,
      pincode,
      gstin,
      legalName,
      planTier: restPlanTier,
      planTemplateKey: restPlanTemplateKey,
      billingInterval: restBillingInterval,
      trialDays: restTrialDays,
      slug: restSlug,
      featureOverrides: restFeatureOverrides,
      tableLimitOverride: restTableLimitOverride,
      segment: restSegment,
      customMonthlyPrice: restCustomMonthlyPrice,
      customLabel: restCustomLabel,
    } = rest;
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

    const baseSlug = (restSlug && String(restSlug).trim()) ? slugify(restSlug) : slugify(restaurantName);
    const slug = await ensureUniqueSlug(baseSlug || 'restaurant');
    const segmentForPlan = restSegment && SEGMENT_ENUM.includes(restSegment) ? restSegment : null;
    let planTier = VALID_TIERS.includes(restPlanTier) ? restPlanTier : 'starter';
    let planFeatureOverrides = {};
    if (restPlanTemplateKey && typeof restPlanTemplateKey === 'string') {
      const trimmed = restPlanTemplateKey.trim();
      const template = applySegmentTemplate(trimmed);
      if (!template) {
        return res.status(400).json({ error: 'Unknown plan template' });
      }
      if (!isPlanTemplateAllowedForSegment(trimmed, segmentForPlan)) {
        return res.status(400).json({ error: 'Plan template does not match segment' });
      }
      planTier = template.tier;
      planFeatureOverrides = template.featureOverrides || {};
    } else if (segmentForPlan === 'cloud_kitchen') {
      const template = applySegmentTemplate('cloud_starter');
      if (template) {
        planTier = template.tier;
        planFeatureOverrides = template.featureOverrides || {};
      }
    }
    const billingInterval = ['monthly', 'yearly'].includes(restBillingInterval) ? restBillingInterval : 'monthly';
    const plan = { tier: planTier, billingInterval, isActive: false };
    // B10: Chotu Full trial runs for 30 days from restaurant provisioning.
    plan.chotuTrialEndsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const trialDays = Number(restTrialDays);
    if (trialDays > 0) {
      plan.trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
      plan.trialTableLimit = 2;
    }
    if (restFeatureOverrides && typeof restFeatureOverrides === 'object') {
      const sanitized = { ...planFeatureOverrides };
      for (const key of Object.keys(restFeatureOverrides)) {
        if (!ALLOWED_FEATURE_KEYS.includes(key)) continue;
        const v = restFeatureOverrides[key];
        if ((key === 'tableLimit' || key === 'orderLimit') && (typeof v === 'number' || v === null)) sanitized[key] = v;
        else if (typeof v === 'boolean') sanitized[key] = v;
      }
      if (Object.keys(sanitized).length > 0) plan.featureOverrides = sanitized;
    } else if (Object.keys(planFeatureOverrides).length > 0) {
      plan.featureOverrides = planFeatureOverrides;
    }
    if (restTableLimitOverride != null && Number(restTableLimitOverride) > 0) {
      plan.tableLimitOverride = Number(restTableLimitOverride);
    }
    if (restCustomMonthlyPrice != null && restCustomMonthlyPrice !== '') {
      plan.customMonthlyPrice = Number(restCustomMonthlyPrice);
    }
    if (restCustomLabel != null && String(restCustomLabel).trim() !== '') {
      plan.customLabel = String(restCustomLabel).trim().slice(0, 120);
    }
    const segment = segmentForPlan;
    const smOverride = SERVICE_MODEL_MODES.includes(rest.serviceModelMode) ? rest.serviceModelMode : null;
    const serviceModel = smOverride ? serviceModelForMode(smOverride) : deriveServiceModel(segment);
    const settings = {
      ...(segment === 'cloud_kitchen' ? { deliveryEnabled: true } : {}),
      serviceModel,
    };
    const restaurant = await Restaurant.create({
      name: restaurantName,
      slug,
      owner: { name: ownerName, email, phone, passwordHash },
      city: city || undefined,
      settings,
      address: address || undefined,
      addressLine2: addressLine2 != null ? String(addressLine2).slice(0, 200) : undefined,
      state: state != null ? String(state).slice(0, 100) : undefined,
      stateCode: stateCode != null ? String(stateCode).slice(0, 20) : undefined,
      pincode: pincode != null ? String(pincode).slice(0, 20) : undefined,
      gstin: gstin != null ? String(gstin).slice(0, 20) : undefined,
      legalName: legalName != null ? String(legalName).slice(0, 200) : undefined,
      segment,
      flags: (segment === 'cafe' || segment === 'qsr') ? { spotMapOrdering: true } : {},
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

export async function rotateDynoToken(req, res) {
  const { rid } = req.params;
  try {
    const restaurant = await Restaurant.findById(rid);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const { token, sec } = generateDynoToken({ restaurantId: rid });
    restaurant.integrations = restaurant.integrations || {};
    restaurant.integrations.dyno = restaurant.integrations.dyno || {};
    restaurant.integrations.dyno.tokenSecret = sec;
    restaurant.integrations.dyno.tokenIssuedAt = new Date();
    restaurant.integrations.dyno.tokenLastUsedAt = null;
    await restaurant.save();

    const baseUrl =
      process.env.PUBLIC_API_BASE_URL ||
      process.env.API_BASE_URL ||
      'https://api.restrobomb.com';
    const tokenUrl = `${baseUrl}/api/v1/webhooks/aggregator/dyno/${token}/orders`;

    res.json({
      tokenUrl,
      issuedAt: restaurant.integrations.dyno.tokenIssuedAt,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function toggleTestStore(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('name isTestStore').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const newValue = !restaurant.isTestStore;
    await Restaurant.updateOne({ _id: id }, { $set: { isTestStore: newValue, healthScore: newValue ? null : restaurant.healthScore } });

    await req.audit('restaurant.toggle_test', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      before: { isTestStore: restaurant.isTestStore },
      after: { isTestStore: newValue },
    });

    res.json({ isTestStore: newValue });
  } catch (err) {
    next(err);
  }
}
