/**
 * Delivery area validation. Shared by check-delivery and createOrder.
 */
import { geocodePinCode } from './pincode.service.js';
import { getDistanceAndTime } from './distance.service.js';

const PINCODE_TOLERANCE_KM = 1.5;
const DEFAULT_DELIVERY_BUFFER_MINUTES = 20;
const DEFAULT_AVG_PREP_MINUTES = 8;

/** Phase 2: distance-based ETA when coords available; else flat buffer. */
function computeDeliveryMinutes(distanceKm, settings) {
  const minutesPerKm = Number(settings?.minutesPerKm) || 4;
  const bufferMin = settings?.deliveryBufferMinutes ?? DEFAULT_DELIVERY_BUFFER_MINUTES;
  if (distanceKm != null && distanceKm > 0) {
    return Math.round(distanceKm * minutesPerKm);
  }
  return bufferMin;
}

/**
 * Validates deliverability and returns fee/ETA. Used by check-delivery and createOrder.
 *
 * @param {object} restaurant - Lean restaurant doc with location, settings
 * @param {string} pinCode - 6-digit customer pin code
 * @param {[number, number] | null} customerCoords - Optional [lng, lat] from GPS
 * @param {object} [opts] - { prepMinutes } for ETA when no order items (check-delivery)
 * @returns {Promise<{
 *   deliverable: boolean,
 *   deliveryCharge: number,
 *   surcharge: number,
 *   totalDeliveryFee: number,
 *   estimatedMinutes?: number,
 *   distanceKm?: number,
 *   locationSource?: 'gps'|'pincode',
 *   message: string | null
 * }>}
 */
export async function validateDeliverability(restaurant, pinCode, customerCoords, opts = {}) {
  const settings = restaurant?.settings || {};
  const mode = settings.deliveryAreaMode || 'radius';
  const defaultCharge = Number(settings.deliveryCharge) || 0;

  // Resolve customer coordinates
  let coords = customerCoords && Array.isArray(customerCoords) && customerCoords.length >= 2
    ? [Number(customerCoords[0]), Number(customerCoords[1])]
    : null;
  let locationSource = coords ? 'gps' : null;

  if (!coords && pinCode) {
    const geocoded = geocodePinCode(String(pinCode).trim());
    if (geocoded) {
      coords = [geocoded.lng, geocoded.lat];
      locationSource = 'pincode';
    }
  }

  // Pincode mode: simple list lookup
  if (mode === 'pincode') {
    const list = settings.serviceablePinCodes || [];
    const match = list.find((p) => String(p?.pinCode || '').trim() === String(pinCode || '').trim());
    if (!match) {
      return {
        deliverable: false,
        deliveryCharge: 0,
        surcharge: 0,
        totalDeliveryFee: 0,
        message: `We don't deliver to pin code ${pinCode || '?'}`,
      };
    }
    const charge = match.deliveryCharge != null ? Number(match.deliveryCharge) : defaultCharge;
    const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
    const deliveryMin = computeDeliveryMinutes(null, settings);
    return {
      deliverable: true,
      deliveryCharge: charge,
      surcharge: 0,
      totalDeliveryFee: charge,
      estimatedMinutes: Math.round(prepMin + deliveryMin),
      distanceKm: null,
      locationSource: locationSource || 'pincode',
      message: null,
    };
  }

  // Radius mode: need coordinates
  const restaurantCoords = restaurant?.location?.coordinates;
  if (!restaurantCoords || restaurantCoords.length < 2) {
    // No restaurant location set - Phase 1 fallback: accept all, use default charge
    const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
    const deliveryMin = computeDeliveryMinutes(null, settings);
    return {
      deliverable: true,
      deliveryCharge: defaultCharge,
      surcharge: 0,
      totalDeliveryFee: defaultCharge,
      estimatedMinutes: Math.round(prepMin + deliveryMin),
      distanceKm: null,
      locationSource: locationSource || 'pincode',
      message: null,
    };
  }

  if (!coords) {
    return {
      deliverable: false,
      deliveryCharge: 0,
      surcharge: 0,
      totalDeliveryFee: 0,
      message: 'Unable to verify delivery area. Please enter a valid 6-digit pin code.',
    };
  }

  const provider = settings.distanceProvider || 'mongodb';
  const { distanceKm } = await getDistanceAndTime(restaurantCoords, coords, provider, restaurant?._id?.toString?.());
  const radius = Number(settings.deliveryRadius) || 5;
  const policy = settings.outsideRadiusPolicy || 'block';
  const surchargeAmt = Number(settings.outsideRadiusSurcharge) || 0;
  const maxKm = Number(settings.outsideRadiusMaxKm) || radius + 5;

  // Within radius — Phase 2: use distance-based ETA when coords available
  if (distanceKm <= radius) {
    const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
    const deliveryMin = computeDeliveryMinutes(distanceKm, settings);
    return {
      deliverable: true,
      deliveryCharge: defaultCharge,
      surcharge: 0,
      totalDeliveryFee: defaultCharge,
      estimatedMinutes: Math.round(prepMin + deliveryMin),
      distanceKm,
      locationSource,
      message: null,
    };
  }

  // Outside radius
  const toleranceKm = locationSource === 'pincode' ? PINCODE_TOLERANCE_KM : 0;
  const effectiveDistance = locationSource === 'pincode' ? distanceKm - toleranceKm : distanceKm;

  if (policy === 'block') {
    if (locationSource === 'pincode' && distanceKm <= radius + toleranceKm) {
      const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
      const deliveryMin = computeDeliveryMinutes(distanceKm, settings);
      return {
        deliverable: true,
        deliveryCharge: defaultCharge,
        surcharge: 0,
        totalDeliveryFee: defaultCharge,
        estimatedMinutes: Math.round(prepMin + deliveryMin),
        distanceKm,
        locationSource,
        message: null,
      };
    }
    return {
      deliverable: false,
      deliveryCharge: 0,
      surcharge: 0,
      totalDeliveryFee: 0,
      distanceKm,
      message: 'We don\'t deliver to your area',
    };
  }

  // Surcharge policy
  if (effectiveDistance <= radius) {
    const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
    const deliveryMin = computeDeliveryMinutes(distanceKm, settings);
    return {
      deliverable: true,
      deliveryCharge: defaultCharge,
      surcharge: 0,
      totalDeliveryFee: defaultCharge,
      estimatedMinutes: Math.round(prepMin + deliveryMin),
      distanceKm,
      locationSource,
      message: null,
    };
  }
  if (distanceKm <= maxKm) {
    const totalFee = defaultCharge + surchargeAmt;
    const prepMin = opts.prepMinutes ?? settings.avgPrepMinutes ?? DEFAULT_AVG_PREP_MINUTES;
    const deliveryMin = computeDeliveryMinutes(distanceKm, settings);
    return {
      deliverable: true,
      deliveryCharge: defaultCharge,
      surcharge: surchargeAmt,
      totalDeliveryFee: totalFee,
      estimatedMinutes: Math.round(prepMin + deliveryMin),
      distanceKm,
      locationSource,
      message: null,
    };
  }
  return {
    deliverable: false,
    deliveryCharge: 0,
    surcharge: 0,
    totalDeliveryFee: 0,
    distanceKm,
    message: 'Too far, even with extra charge',
  };
}
