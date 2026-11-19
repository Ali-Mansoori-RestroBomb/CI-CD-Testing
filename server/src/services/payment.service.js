/**
 * Payment gateway abstraction layer.
 * Strategy pattern: register gateway handlers, call them by name.
 * Each restaurant configures its own gateway credentials.
 */
import crypto from 'crypto';
import Razorpay from 'razorpay';
import { Cashfree } from 'cashfree-pg';
import Restaurant from '../models/Restaurant.js';
import { encryptSecret, decryptSecret } from '../utils/encryption.js';
import { getPhonePeToken } from './phonepeToken.js';

// Re-export encryption helpers so existing importers (e.g. restaurant.controller.js)
// keep working. The canonical implementation lives in ../utils/encryption.js.
export { encryptSecret, decryptSecret };

// Test seam: HTTP for gateways that use raw fetch (PhonePe v2). Tests call __setFetch.
let _fetch = (...a) => fetch(...a);
export function __setFetch(fn) { _fetch = fn; }

// ---------------------------------------------------------------------------
// Gateway registry (strategy pattern)
// ---------------------------------------------------------------------------
const gateways = {};

function registerGateway(name, handler) {
  gateways[name] = handler;
}

// ---------------------------------------------------------------------------
// Razorpay implementation
// ---------------------------------------------------------------------------
const RAZORPAY_API = 'https://api.razorpay.com/v1';
/**
 * Upper bound on one Razorpay read. A kiosk waits on these (status poll, give-up)
 * and its own request gives up at 15 s: an unbounded read (Node's connect timeout
 * alone is 10 s, and a status check makes two) let the server finish a give-up the
 * kiosk had already reported as failed.
 */
let razorpayTimeoutMs = 5000;
export function __setRazorpayTimeout(ms) { razorpayTimeoutMs = ms; } // test-only

async function razorpayGet(config, path) {
  const auth = Buffer.from(`${config.keyId}:${decryptSecret(config.keySecretEncrypted)}`).toString('base64');
  const res = await _fetch(`${RAZORPAY_API}${path}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(razorpayTimeoutMs),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.description || 'Razorpay request failed');
  return data;
}

const razorpayHandler = {
  async createOrder(config, { amount, currency, receipt, notes }) {
    const instance = new Razorpay({
      key_id: config.keyId,
      key_secret: decryptSecret(config.keySecretEncrypted),
    });
    const order = await instance.orders.create({
      amount, // paise
      currency,
      receipt,
      notes,
    });
    return {
      gatewayOrderId: order.id,
      amount: order.amount,
      currency: order.currency,
      gatewayPublicKey: config.keyId,
    };
  },

  verifyPayment(config, { gatewayOrderId, gatewayPaymentId, gatewaySignature }) {
    const expected = crypto
      .createHmac('sha256', decryptSecret(config.keySecretEncrypted))
      .update(`${gatewayOrderId}|${gatewayPaymentId}`)
      .digest('hex');
    return expected === gatewaySignature;
  },

  /**
   * Live state of a Razorpay order. 'paid' means Razorpay collected the order's full
   * amount; anything else ('created', 'attempted') is still PENDING — a failed attempt
   * can be retried on the same order, so Razorpay has no terminal FAILED here.
   * `amount` is the order's own amount, so the caller can refuse a mismatch.
   */
  async getStatus(config, { gatewayOrderId }) {
    const order = await razorpayGet(config, `/orders/${encodeURIComponent(gatewayOrderId)}`);
    if (order.status !== 'paid') return { state: 'PENDING', raw: order };
    const payments = await razorpayGet(config, `/orders/${encodeURIComponent(gatewayOrderId)}/payments`);
    const captured = (payments.items || []).find((p) => p.status === 'captured');
    // `amount` is the order amount WE created it with: Razorpay marks it paid only once
    // that is collected, and amount_paid can include a customer-borne convenience fee.
    return { state: 'COMPLETED', amount: order.amount, gatewayPaymentId: captured?.id, raw: order };
  },
};
registerGateway('razorpay', razorpayHandler);
export const __razorpay = razorpayHandler; // test-only

// ---------------------------------------------------------------------------
// Cashfree implementation
// ---------------------------------------------------------------------------
registerGateway('cashfree', {
  async createOrder(config, { amount, currency, receipt, notes, customerPhone, customerName }) {
    Cashfree.XClientId = config.appId;
    Cashfree.XClientSecret = decryptSecret(config.secretKeyEncrypted);
    Cashfree.XEnvironment = process.env.NODE_ENV === 'production'
      ? Cashfree.Environment.PRODUCTION
      : Cashfree.Environment.SANDBOX;

    const request = {
      order_amount: amount / 100, // Cashfree uses rupees, not paise
      order_currency: currency,
      order_id: receipt,
      customer_details: {
        customer_id: receipt,
        customer_phone: customerPhone || '9999999999',
        customer_name: customerName || 'Customer',
      },
      order_note: notes?.description || '',
    };
    const response = await Cashfree.PGCreateOrder('2023-08-01', request);
    const order = response.data;
    return {
      gatewayOrderId: order.cf_order_id?.toString() || order.order_id,
      amount,
      currency,
      gatewayPublicKey: config.appId,
      paymentSessionId: order.payment_session_id,
    };
  },

  verifyPayment(config, { gatewayOrderId, gatewayPaymentId, gatewaySignature }) {
    // Cashfree webhook signature verification
    const payload = gatewayOrderId + gatewayPaymentId;
    const expected = crypto
      .createHmac('sha256', decryptSecret(config.secretKeyEncrypted))
      .update(payload)
      .digest('base64');
    return expected === gatewaySignature;
  },
});

// ---------------------------------------------------------------------------
// PhonePe implementation — Standard Checkout v2 (OAuth O-Bearer, redirect flow)
// ---------------------------------------------------------------------------
const PHONEPE_BASE = () => (process.env.NODE_ENV === 'production'
  ? 'https://api.phonepe.com/apis/pg'
  : 'https://api-preprod.phonepe.com/apis/pg-sandbox');

// Config may arrive stored (clientSecretEncrypted) or plain (tests). Normalize.
function phonepeCreds(config) {
  return config.clientSecretEncrypted
    ? { clientId: config.clientId, clientSecret: decryptSecret(config.clientSecretEncrypted), clientVersion: config.clientVersion }
    : config;
}

const phonepeHandler = {
  async createOrder(config, { amount, currency, receipt }) {
    const creds = phonepeCreds(config);
    const token = await getPhonePeToken(creds, { restaurantId: receipt, fetchImpl: _fetch });
    const redirectUrl = `${process.env.PWA_URL || process.env.CLIENT_URL}/payment/callback?order=${encodeURIComponent(receipt)}`;
    const res = await _fetch(`${PHONEPE_BASE()}/checkout/v2/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${token}` },
      body: JSON.stringify({
        merchantOrderId: receipt,
        amount,
        paymentFlow: { type: 'PG_CHECKOUT', merchantUrls: { redirectUrl } },
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.redirectUrl) {
      throw new Error(data?.message || 'PhonePe create payment failed');
    }
    return { gatewayOrderId: receipt, amount, currency, gatewayPublicKey: creds.clientId, redirectUrl: data.redirectUrl };
  },

  async getStatus(config, { gatewayOrderId }) {
    const creds = phonepeCreds(config);
    const token = await getPhonePeToken(creds, { restaurantId: gatewayOrderId, fetchImpl: _fetch });
    const res = await _fetch(`${PHONEPE_BASE()}/checkout/v2/order/${encodeURIComponent(gatewayOrderId)}/status`, {
      headers: { Authorization: `O-Bearer ${token}` },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.message || 'PhonePe status check failed');
    return { state: data.state, raw: data };
  },

  async verifyPayment(config, { gatewayOrderId }) {
    const { state } = await this.getStatus(config, { gatewayOrderId });
    return state === 'COMPLETED';
  },
};
registerGateway('phonepe', phonepeHandler);
export const __phonepe = phonepeHandler; // test-only

// ---------------------------------------------------------------------------
// Paytm implementation (REST API)
// ---------------------------------------------------------------------------
registerGateway('paytm', {
  async createOrder(config, { amount, currency, receipt }) {
    const mid = config.mid;
    const merchantKey = decryptSecret(config.merchantKeyEncrypted);

    // Generate checksum using Paytm's method
    const paytmParams = {
      body: {
        requestType: 'Payment',
        mid,
        websiteName: process.env.NODE_ENV === 'production' ? 'DEFAULT' : 'WEBSTAGING',
        orderId: receipt,
        txnAmount: { value: (amount / 100).toFixed(2), currency },
      },
    };

    // Paytm checksum generation
    const body = JSON.stringify(paytmParams.body);
    const signature = crypto
      .createHmac('sha256', merchantKey)
      .update(body)
      .digest('hex');

    paytmParams.head = { signature };

    const baseUrl = process.env.NODE_ENV === 'production'
      ? 'https://securegw.paytm.in'
      : 'https://securegw-stage.paytm.in';

    const res = await fetch(
      `${baseUrl}/theia/api/v1/initiateTransaction?mid=${mid}&orderId=${receipt}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(paytmParams),
      }
    );
    const data = await res.json();
    if (data.body?.resultInfo?.resultStatus !== 'S') {
      throw new Error(data.body?.resultInfo?.resultMsg || 'Paytm order creation failed');
    }
    return {
      gatewayOrderId: receipt,
      amount,
      currency,
      gatewayPublicKey: mid,
      txnToken: data.body?.txnToken,
    };
  },

  verifyPayment(config, { gatewayOrderId, gatewayPaymentId, gatewaySignature }) {
    // Paytm verification via checksum
    const merchantKey = decryptSecret(config.merchantKeyEncrypted);
    const body = JSON.stringify({ mid: config.mid, orderId: gatewayOrderId });
    const expected = crypto
      .createHmac('sha256', merchantKey)
      .update(body)
      .digest('hex');
    return expected === gatewaySignature;
  },
});

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Get the gateway config for a restaurant (never returns raw secrets).
 * Returns null if online payments are not configured.
 */
export async function getGatewayConfig(restaurantId) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select('paymentConfig settings.currency')
    .lean();
  if (!restaurant?.paymentConfig?.onlinePaymentsEnabled) return null;
  const gateway = restaurant.paymentConfig.activeGateway;
  if (!gateway || !restaurant.paymentConfig[gateway]) return null;
  return {
    gateway,
    config: restaurant.paymentConfig[gateway],
    currency: restaurant.settings?.currency || 'INR',
    dineInPaymentMode: restaurant.paymentConfig.dineInPaymentMode,
    codEnabled: restaurant.paymentConfig.codEnabled,
  };
}

/**
 * Create a payment order via the restaurant's configured gateway.
 * Returns { gatewayOrderId, amount, currency, gatewayPublicKey, ...extra }.
 */
export async function createPaymentOrder(restaurantId, opts) {
  const gwConfig = await getGatewayConfig(restaurantId);
  if (!gwConfig) throw new Error('Online payments not configured');
  const handler = gateways[gwConfig.gateway];
  if (!handler) throw new Error(`Unsupported gateway: ${gwConfig.gateway}`);
  return handler.createOrder(gwConfig.config, {
    ...opts,
    currency: opts.currency || gwConfig.currency,
  });
}

/**
 * Verify a payment via the restaurant's configured gateway.
 * Returns true if signature is valid, false otherwise.
 */
export async function verifyPaymentSignature(restaurantId, params) {
  const gwConfig = await getGatewayConfig(restaurantId);
  if (!gwConfig) throw new Error('Online payments not configured');
  const handler = gateways[gwConfig.gateway];
  if (!handler) throw new Error(`Unsupported gateway: ${gwConfig.gateway}`);
  return handler.verifyPayment(gwConfig.config, params);
}

/**
 * Query the live order state from the restaurant's gateway (PhonePe v2, Razorpay).
 * Returns { state: 'COMPLETED'|'FAILED'|'PENDING', gateway, raw, amount?, gatewayPaymentId? }
 * (`amount` = what was collected, in paise, when the gateway reports it). Throws if
 * the active gateway has no status-check capability.
 */
export async function getGatewayOrderStatus(restaurantId, { gatewayOrderId }) {
  const gwConfig = await getGatewayConfig(restaurantId);
  if (!gwConfig) throw new Error('Online payments not configured');
  const handler = gateways[gwConfig.gateway];
  if (!handler?.getStatus) throw new Error(`Gateway ${gwConfig.gateway} has no status check`);
  const status = await handler.getStatus(gwConfig.config, { gatewayOrderId });
  return { ...status, gateway: gwConfig.gateway };
}

/**
 * Get the public-facing payment config for the customer PWA.
 * Never includes secrets — only public keys and feature flags.
 */
export function getPublicPaymentConfig(restaurant) {
  const pc = restaurant?.paymentConfig;
  if (!pc?.onlinePaymentsEnabled || !pc.activeGateway) {
    return {
      onlinePaymentsEnabled: false,
      dineInPaymentMode: 'post_pay',
      codEnabled: true,
      gateway: null,
      gatewayPublicKey: null,
    };
  }
  const gateway = pc.activeGateway;
  let gatewayPublicKey = null;
  if (gateway === 'razorpay') gatewayPublicKey = pc.razorpay?.keyId || null;
  else if (gateway === 'cashfree') gatewayPublicKey = pc.cashfree?.appId || null;
  else if (gateway === 'phonepe') gatewayPublicKey = pc.phonepe?.clientId || null;
  else if (gateway === 'paytm') gatewayPublicKey = pc.paytm?.mid || null;

  return {
    onlinePaymentsEnabled: true,
    dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
    codEnabled: pc.codEnabled !== false,
    gateway,
    gatewayPublicKey,
  };
}
