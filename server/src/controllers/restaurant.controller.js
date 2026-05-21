import { createHash, randomBytes, randomUUID } from 'crypto';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import PrintJob from '../models/PrintJob.js';
import PrintRelayKey from '../models/PrintRelayKey.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateDeliveryQRPng } from '../services/qr.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendPushForMarketing, isPushConfigured, saveOwnerPushSubscription } from '../services/push.service.js';
import { encryptSecret } from '../services/payment.service.js';
import { validateTreeNodes } from '../utils/validateTreeNodes.js';
import { buildEscPosOrderReceipt, queuePrintJob } from '../services/printer.service.js';
import { buildEscPosKOTSample } from '../services/kot.service.js';

export async function getMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    let restaurant = await Restaurant.findById(restaurantId).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    // Backfill: cloud kitchens must have deliveryEnabled (fix for existing restaurants)
    if (restaurant.segment === 'cloud_kitchen' && restaurant.settings?.deliveryEnabled !== true) {
      await Restaurant.findByIdAndUpdate(restaurantId, {
        $set: { 'settings.deliveryEnabled': true },
      });
      restaurant = await Restaurant.findById(restaurantId).select('-owner.passwordHash');
    }
    const out = restaurant.toObject();
    out.hasPrintAgentToken = !!out.printAgentToken;
    delete out.printAgentToken;
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function updateOnboarding(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const { phase, completedStep, growMissionCompleted } = req.body;

    if (phase) {
      const validPhases = ['identity', 'menu', 'launchpad', 'live'];
      if (!validPhases.includes(phase)) {
        return res.status(400).json({ error: 'Invalid phase' });
      }
      restaurant.onboarding = restaurant.onboarding || {};
      restaurant.onboarding.phase = phase;
      if (phase === 'live') {
        restaurant.onboarding.goLiveAt = new Date();
      }
    }

    if (completedStep) {
      const validSteps = ['restaurant', 'menu', 'tables', 'qr', 'address', 'printer', 'testOrder'];
      restaurant.onboarding = restaurant.onboarding || {};
      const steps = restaurant.onboarding.completedSteps || [];
      if (validSteps.includes(completedStep) && !steps.includes(completedStep)) {
        steps.push(completedStep);
        restaurant.onboarding.completedSteps = steps;
      }
    }

    if (growMissionCompleted) {
      restaurant.onboarding = restaurant.onboarding || {};
      const done = restaurant.onboarding.growMissionsCompleted || [];
      if (!done.includes(growMissionCompleted)) {
        done.push(growMissionCompleted);
        restaurant.onboarding.growMissionsCompleted = done;
      }
    }

    await restaurant.save();
    res.json({ onboarding: restaurant.onboarding });
  } catch (err) {
    next(err);
  }
}

export async function patchMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const current = await Restaurant.findById(restaurantId).select('segment settings plan.tier').lean();
    if (!current) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const updates = {};
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.logo !== undefined) updates.logo = req.body.logo;
    if (req.body.city !== undefined) updates.city = req.body.city;
    if (req.body.address !== undefined) updates.address = req.body.address;
    if (req.body.addressLine2 !== undefined) updates.addressLine2 = req.body.addressLine2;
    if (req.body.state !== undefined) updates.state = req.body.state;
    if (req.body.stateCode !== undefined) updates.stateCode = req.body.stateCode;
    if (req.body.pincode !== undefined) updates.pincode = req.body.pincode;
    if (req.body.location !== undefined) {
      const loc = req.body.location;
      if (loc && loc.type === 'Point' && Array.isArray(loc.coordinates) && loc.coordinates.length >= 2) {
        updates.location = { type: 'Point', coordinates: [Number(loc.coordinates[0]), Number(loc.coordinates[1])] };
      } else if (loc === null) {
        updates.location = null;
      }
    }
    if (req.body.gstin !== undefined) updates.gstin = req.body.gstin;
    if (req.body.legalName !== undefined) updates.legalName = req.body.legalName;
    if (req.body.owner && typeof req.body.owner === 'object') {
      const o = req.body.owner;
      if (o.email !== undefined) {
        const em = String(o.email).trim();
        if (em && !em.toLowerCase().includes('@placeholder.restrobomb.com')) {
          updates['owner.email'] = em;
        }
      }
    }
    if (req.body.slug !== undefined) {
      const raw = req.body.slug != null ? String(req.body.slug).trim() : '';
      const baseSlug = raw ? slugify(raw) : null;
      if (baseSlug) {
        updates.slug = await ensureUniqueSlug(baseSlug, restaurantId);
      }
    }
    const validSegments = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'];
    const segmentUnset = current.segment == null || current.segment === '';
    if (req.body.segment !== undefined && segmentUnset) {
      if (validSegments.includes(req.body.segment)) updates.segment = req.body.segment;
      else if (req.body.segment === null) updates.segment = null;
    }
    if (req.body.settings && typeof req.body.settings === 'object') {
      updates.settings = { ...(current?.settings || {}), ...req.body.settings };
      if (updates.settings.deliveryEnabled === true && !hasPlanFeature(current, 'delivery')) {
        updates.settings.deliveryEnabled = false;
      }
      if (updates.settings.roomServiceEnabled === true && !hasPlanFeature(current, 'roomService')) {
        updates.settings.roomServiceEnabled = false;
      }
      if (updates.settings.tableSessionIdleTimeoutMinutes != null) {
        const n = Math.floor(Number(updates.settings.tableSessionIdleTimeoutMinutes)) || 0;
        updates.settings.tableSessionIdleTimeoutMinutes = Math.max(0, Math.min(1440, n));
      }
      if (updates.settings.kitchen && typeof updates.settings.kitchen === 'object') {
        const k = updates.settings.kitchen;
        if (Array.isArray(k.stations)) {
          const names = new Set();
          k.stations = k.stations.filter((s) => {
            if (!s.name || typeof s.name !== 'string') return false;
            const n = s.name.trim();
            if (names.has(n)) return false;
            names.add(n);
            s.name = n;
            s.chefCount = Math.max(1, Math.min(20, Number(s.chefCount) || 2));
            s.courseOrders = (Array.isArray(s.courseOrders) ? s.courseOrders : [])
              .map(Number).filter((v) => v >= 1 && v <= 5);
            return true;
          });
          if (k.stations.length === 0) k.stations = undefined;
        }
        k.autoFireBufferMinutes = Math.max(1, Math.min(15, Number(k.autoFireBufferMinutes) || 3));
      }
      if (updates.segment === 'cafe') {
        updates.settings.kitchen = updates.settings.kitchen || {};
        updates.settings.kitchen.cafeMode = true;
      }
      if (updates.segment === 'cloud_kitchen') {
        updates.settings.deliveryEnabled = true;
      }
    }
    if (updates.segment === 'cafe' && !updates.settings) {
      updates.settings = { ...(current?.settings || {}), kitchen: { ...(current?.settings?.kitchen || {}), cafeMode: true } };
    }
    if (updates.segment === 'cloud_kitchen' && !updates.settings) {
      updates.settings = { ...(current?.settings || {}), deliveryEnabled: true };
    }
    const restaurant = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $set: updates },
      { new: true, runValidators: true }
    ).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    res.json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function getDeliveryQR(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('slug').lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const size = ['small', 'medium', 'large'].includes(req.query.size) ? req.query.size : 'medium';
    const png = await generateDeliveryQRPng(restaurantId, restaurant?.slug, size);
    res.set('Content-Type', 'image/png');
    res.set('Content-Disposition', `inline; filename="delivery-qr-${size}.png"`);
    res.send(png);
  } catch (err) {
    next(err);
  }
}

export async function testPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const settings = restaurant.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    const variant = req.query?.type === 'kot' ? 'kot' : 'receipt';
    const buf = variant === 'kot'
      ? buildEscPosKOTSample(restaurant)
      : buildEscPosOrderReceipt(
          { orderNumber: 'TEST-0001', items: [{ name: 'Test Item', quantity: 1, price: 100 }], total: 100, createdAt: new Date() },
          restaurant
        );

    const label = variant === 'kot' ? 'Test KOT' : 'Test receipt';
    await queuePrintJob(restaurantId, buf, {
      type: variant === 'kot' ? 'kot' : 'receipt',
      printerKey: variant === 'kot' ? 'kot' : 'bill',
      label,
    });
    console.log(`[test-print] Restaurant ${restaurantId} test ${variant} queued`);
    res.json({ success: true, message: `${label} sent` });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /restaurants/me/payment-config
 * Returns payment config for the owner dashboard. Secrets replaced with boolean flags.
 */
export async function getPaymentConfigOwner(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('paymentConfig').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const pc = restaurant.paymentConfig || {};
    res.json({
      onlinePaymentsEnabled: pc.onlinePaymentsEnabled || false,
      dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
      codEnabled: pc.codEnabled !== false,
      activeGateway: pc.activeGateway || null,
      razorpay: {
        keyId: pc.razorpay?.keyId || '',
        keySecretSet: !!pc.razorpay?.keySecretEncrypted,
      },
      cashfree: {
        appId: pc.cashfree?.appId || '',
        secretKeySet: !!pc.cashfree?.secretKeyEncrypted,
      },
      phonepe: {
        merchantId: pc.phonepe?.merchantId || '',
        saltKeySet: !!pc.phonepe?.saltKeyEncrypted,
        saltIndex: pc.phonepe?.saltIndex || 1,
      },
      paytm: {
        mid: pc.paytm?.mid || '',
        merchantKeySet: !!pc.paytm?.merchantKeyEncrypted,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/me/payment-config
 * Updates payment config. Encrypts secrets before storing.
 */
export async function updatePaymentConfig(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const body = req.body;
    const updates = {};

    if (body.onlinePaymentsEnabled !== undefined) {
      updates['paymentConfig.onlinePaymentsEnabled'] = !!body.onlinePaymentsEnabled;
    }
    if (body.dineInPaymentMode !== undefined) {
      const valid = ['post_pay', 'pre_pay', 'both'];
      if (valid.includes(body.dineInPaymentMode)) {
        updates['paymentConfig.dineInPaymentMode'] = body.dineInPaymentMode;
      }
    }
    if (body.codEnabled !== undefined) {
      updates['paymentConfig.codEnabled'] = !!body.codEnabled;
    }
    if (body.activeGateway !== undefined) {
      const validGateways = ['razorpay', 'cashfree', 'phonepe', 'paytm', null];
      if (validGateways.includes(body.activeGateway)) {
        updates['paymentConfig.activeGateway'] = body.activeGateway;
      }
    }

    // Razorpay credentials
    if (body.razorpay) {
      if (body.razorpay.keyId !== undefined) {
        updates['paymentConfig.razorpay.keyId'] = body.razorpay.keyId || '';
      }
      if (body.razorpay.keySecret) {
        updates['paymentConfig.razorpay.keySecretEncrypted'] = encryptSecret(body.razorpay.keySecret);
      }
    }

    // Cashfree credentials
    if (body.cashfree) {
      if (body.cashfree.appId !== undefined) {
        updates['paymentConfig.cashfree.appId'] = body.cashfree.appId || '';
      }
      if (body.cashfree.secretKey) {
        updates['paymentConfig.cashfree.secretKeyEncrypted'] = encryptSecret(body.cashfree.secretKey);
      }
    }

    // PhonePe credentials
    if (body.phonepe) {
      if (body.phonepe.merchantId !== undefined) {
        updates['paymentConfig.phonepe.merchantId'] = body.phonepe.merchantId || '';
      }
      if (body.phonepe.saltKey) {
        updates['paymentConfig.phonepe.saltKeyEncrypted'] = encryptSecret(body.phonepe.saltKey);
      }
      if (body.phonepe.saltIndex !== undefined) {
        updates['paymentConfig.phonepe.saltIndex'] = Number(body.phonepe.saltIndex) || 1;
      }
    }

    // Paytm credentials
    if (body.paytm) {
      if (body.paytm.mid !== undefined) {
        updates['paymentConfig.paytm.mid'] = body.paytm.mid || '';
      }
      if (body.paytm.merchantKey) {
        updates['paymentConfig.paytm.merchantKeyEncrypted'] = encryptSecret(body.paytm.merchantKey);
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    await Restaurant.updateOne({ _id: restaurantId }, { $set: updates });
    // Return updated config (call getPaymentConfigOwner logic)
    const restaurant = await Restaurant.findById(restaurantId).select('paymentConfig').lean();
    const pc = restaurant.paymentConfig || {};
    res.json({
      onlinePaymentsEnabled: pc.onlinePaymentsEnabled || false,
      dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
      codEnabled: pc.codEnabled !== false,
      activeGateway: pc.activeGateway || null,
      razorpay: {
        keyId: pc.razorpay?.keyId || '',
        keySecretSet: !!pc.razorpay?.keySecretEncrypted,
      },
      cashfree: {
        appId: pc.cashfree?.appId || '',
        secretKeySet: !!pc.cashfree?.secretKeyEncrypted,
      },
      phonepe: {
        merchantId: pc.phonepe?.merchantId || '',
        saltKeySet: !!pc.phonepe?.saltKeyEncrypted,
        saltIndex: pc.phonepe?.saltIndex || 1,
      },
      paytm: {
        mid: pc.paytm?.mid || '',
        merchantKeySet: !!pc.paytm?.merchantKeyEncrypted,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/me/push-subscription — save owner push for new-order notifications */
export async function saveOwnerPushSubscriptionHandler(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const subscription = req.body?.subscription;
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: 'subscription object with endpoint and keys (p256dh, auth) required' });
    }
    if (!isPushConfigured()) return res.status(503).json({ error: 'Push notifications not configured' });
    await saveOwnerPushSubscription(restaurantId, req.user.id, subscription, req.user.role || null);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function sendMarketingPush(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const { title, body, targetUrl, segment } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'title required' });
    }
    if (!isPushConfigured()) {
      return res.status(503).json({ error: 'Push notifications not configured' });
    }
    const opts = {};
    if (targetUrl && String(targetUrl).trim()) opts.targetUrl = String(targetUrl).trim();
    if (segment && ['all', 'active_7d', 'inactive_30d', 'veg_only', 'high_value'].includes(segment)) opts.segment = segment;
    await sendPushForMarketing(restaurantId, String(title).trim().slice(0, 100), (body && String(body).trim().slice(0, 200)) || '', opts);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getFrequentItems(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId).select('settings.frequentItemIds').lean();
    const ids = restaurant?.settings?.frequentItemIds || [];
    if (ids.length === 0) return res.json([]);
    const items = await MenuItem.find({ _id: { $in: ids }, restaurantId })
      .select('_id name price category imageUrl isVeg')
      .lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function getOrderingFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.orderingFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.orderingFlow || { mode: 'direct' });
  } catch (err) {
    next(err);
  }
}

export async function updateOrderingFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { mode, decisionTree } = req.body;

    if (mode && !['direct', 'guided'].includes(mode)) {
      return res.status(400).json({ error: 'mode must be "direct" or "guided"' });
    }

    if (mode === 'guided' && Array.isArray(decisionTree) && decisionTree.length > 0) {
      const categories = await MenuItem.distinct('category', { restaurantId, isAvailable: true });
      const catSet = new Set(categories);
      const nodeMap = new Map(decisionTree.map((n) => [n.id, n]));

      for (const node of decisionTree) {
        if (!node.id || !node.question || !Array.isArray(node.options) || node.options.length < 2) {
          return res.status(400).json({ error: `Question "${node.question || node.id}" must have at least 2 options` });
        }
        for (const opt of node.options) {
          if (!opt.label) return res.status(400).json({ error: 'Each option must have a label' });
          if (opt.nextNodeId && !nodeMap.has(opt.nextNodeId)) {
            return res.status(400).json({ error: `Option "${opt.label}" points to non-existent question "${opt.nextNodeId}"` });
          }
          if (!opt.nextNodeId && (!opt.categories || opt.categories.length === 0)) {
            return res.status(400).json({ error: `Option "${opt.label}" must lead to a question or show categories` });
          }
          if (opt.categories) {
            for (const cat of opt.categories) {
              if (!catSet.has(cat)) {
                return res.status(400).json({ error: `Category "${cat}" not found in your menu` });
              }
            }
          }
        }
      }

      const reachable = new Set();
      const stack = [decisionTree[0].id];
      let depth = 0;
      const depthMap = new Map([[decisionTree[0].id, 0]]);
      while (stack.length > 0) {
        const nodeId = stack.pop();
        if (reachable.has(nodeId)) continue;
        reachable.add(nodeId);
        const node = nodeMap.get(nodeId);
        if (!node) continue;
        const d = depthMap.get(nodeId) || 0;
        if (d > 5) return res.status(400).json({ error: 'Decision tree exceeds 5 levels deep' });
        for (const opt of node.options) {
          if (opt.nextNodeId && !reachable.has(opt.nextNodeId)) {
            depthMap.set(opt.nextNodeId, d + 1);
            stack.push(opt.nextNodeId);
          }
        }
      }

      const orphans = decisionTree.filter((n) => !reachable.has(n.id));
      if (orphans.length > 0) {
        return res.status(400).json({ error: `Unreachable questions: ${orphans.map((n) => n.question || n.id).join(', ')}` });
      }
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.orderingFlow.mode': mode || 'direct',
        ...(decisionTree && { 'settings.orderingFlow.decisionTree': decisionTree }),
      },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.guidedFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.guidedFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}

export async function updateGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;
    const nodesArr = Array.isArray(nodes) ? nodes : [];
    const rootsArr = Array.isArray(rootChildren) ? rootChildren : [];

    if (enabled === true) {
      if (nodesArr.length === 0 || rootsArr.length === 0) {
        return res.status(400).json({
          error: 'When enabling guided flow, provide a non-empty tree (rootChildren and nodes)',
        });
      }
      const result = await validateTreeNodes(nodesArr, rootsArr, restaurantId);
      if (!result.valid) return res.status(400).json({ error: result.error });
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.guidedFlow.enabled': enabled === true,
        'settings.guidedFlow.rootChildren': rootsArr,
        'settings.guidedFlow.nodes': nodesArr,
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.fastPosFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.fastPosFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}

export async function updateFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;
    const nodesArr = Array.isArray(nodes) ? nodes : [];
    const rootsArr = Array.isArray(rootChildren) ? rootChildren : [];

    if (enabled === true) {
      if (nodesArr.length === 0 || rootsArr.length === 0) {
        return res.status(400).json({
          error: 'When enabling fast POS flow, provide a non-empty tree (rootChildren and nodes)',
        });
      }
      const result = await validateTreeNodes(nodesArr, rootsArr, restaurantId);
      if (!result.valid) return res.status(400).json({ error: result.error });
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.fastPosFlow.enabled': enabled === true,
        'settings.fastPosFlow.rootChildren': rootsArr,
        'settings.fastPosFlow.nodes': nodesArr,
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/me/print-agent-token — UUID for Socket.IO print agent (regenerate invalidates old).
 * TODO(print-agent-v2): deprecate in favor of POST /print-agent/pair/start (returns short code + QR).
 */
export async function generatePrintAgentToken(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(403).json({ error: 'Forbidden' });
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    restaurant.printAgentToken = randomUUID();
    await restaurant.save();
    res.json({ token: restaurant.printAgentToken });
  } catch (err) {
    next(err);
  }
}

// ── Print relay API keys (owner only; long-lived, no JWT in .env) ─────

const PRINT_RELAY_SECRET_PREFIX = 'rbpr_';

/** POST /restaurants/me/print-relay-keys — create key; plain secret returned once */
export async function createPrintRelayKey(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(403).json({ error: 'Forbidden' });
    const label = String(req.body?.label || '').trim().slice(0, 80);
    const randomPart = randomBytes(24).toString('base64url');
    const plain = `${PRINT_RELAY_SECRET_PREFIX}${randomPart}`;
    const keyHash = createHash('sha256').update(plain, 'utf8').digest('hex');
    const keyPrefix = `${plain.slice(0, 12)}…`;
    await PrintRelayKey.create({ restaurantId, keyHash, keyPrefix, label });
    res.status(201).json({
      key: plain,
      keyPrefix,
      label,
      message:
        'Save this key in the print relay .env as PRINT_RELAY_KEY. It cannot be shown again — revoke and create a new key if lost.',
    });
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/me/print-relay-keys */
export async function listPrintRelayKeys(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const rows = await PrintRelayKey.find({ restaurantId })
      .select('keyPrefix label lastUsedAt createdAt')
      .sort({ createdAt: -1 })
      .lean();
    res.json(
      rows.map((r) => ({
        id: r._id,
        keyPrefix: r.keyPrefix,
        label: r.label,
        lastUsedAt: r.lastUsedAt,
        createdAt: r.createdAt,
      }))
    );
  } catch (err) {
    next(err);
  }
}

/** DELETE /restaurants/me/print-relay-keys/:keyId */
export async function revokePrintRelayKey(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { keyId } = req.params;
    const r = await PrintRelayKey.deleteOne({ _id: keyId, restaurantId });
    if (r.deletedCount === 0) return res.status(404).json({ error: 'Key not found' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ── Print relay endpoints ───────────────────────────────────────────

/** GET /restaurants/me/print-jobs — relay agent polls this */
export async function getPendingPrintJobs(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const jobs = await PrintJob.find({
      restaurantId,
      status: 'pending',
    })
      .sort({ createdAt: 1 })
      .limit(10)
      .lean();
    res.json(jobs);
  } catch (err) {
    next(err);
  }
}

/** PATCH /restaurants/me/print-jobs/:jobId/done — relay marks job as printed or failed */
export async function markPrintJobDone(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { jobId } = req.params;
    const { success, failReason } = req.body;
    const update = {
      status: success === false ? 'failed' : 'printed',
      printedAt: new Date(),
      $inc: { attempts: 1 },
    };
    if (failReason) update.failReason = String(failReason).slice(0, 200);
    const job = await PrintJob.findOneAndUpdate(
      { _id: jobId, restaurantId },
      update,
      { new: true }
    );
    if (!job) return res.status(404).json({ error: 'Print job not found' });
    res.json({ ok: true, status: job.status });
  } catch (err) {
    next(err);
  }
}

const AGENT_STALE_MS = 90 * 1000;

/** PATCH /api/v1/restaurants/me/dismissed-flags — auth: requireOwner.
 *  Body: { <flagKey>: true|false, ... } — only boolean values are persisted. */
export async function updateDismissedFlags(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const updates = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (typeof v === 'boolean') updates[`dismissedFlags.${k}`] = v;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'No flags provided' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: updates });
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** GET /api/v1/restaurants/me/print-agent/status — auth: requireOwner */
export async function getPrintAgentStatus(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId)
      .select('printAgents printAgentStatus')
      .lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });

    const now = Date.now();
    const arrayAgents = (r.printAgents || []).map((a) => ({
      agentId: a.agentId || null,
      deviceLabel: a.deviceLabel || null,
      platform: a.platform || null,
      version: a.version || null,
      printerKeys: a.printerKeys || [],
      lastSeenAt: a.lastSeenAt || null,
      connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
    }));

    // Legacy single-field fallback: if no printAgents[] entries but the legacy
    // printAgentStatus subdoc has data, surface it as a single "legacy" agent.
    const legacy = r.printAgentStatus;
    if (arrayAgents.length === 0 && legacy?.lastSeenAt) {
      arrayAgents.push({
        agentId: legacy.agentId || null,
        deviceLabel: 'Legacy EXE',
        platform: 'windows',
        version: legacy.version || null,
        printerKeys: legacy.printerKeys || [],
        lastSeenAt: legacy.lastSeenAt,
        connected: !!(legacy.lastSeenAt && now - new Date(legacy.lastSeenAt).getTime() < AGENT_STALE_MS),
      });
    }

    res.json({
      agents: arrayAgents,
      anyConnected: arrayAgents.some((a) => a.connected),
      totalAgents: arrayAgents.length,
    });
  } catch (err) {
    next(err);
  }
}

