/**
 * Payment gateway abstraction layer.
 * Strategy pattern: register gateway handlers, call them by name.
 * Each restaurant configures its own gateway credentials.
 */
import crypto from 'crypto';
import Razorpay from 'razorpay';
import { Cashfree } from 'cashfree-pg';
import Restaurant from '../models/Restaurant.js';

// ---------------------------------------------------------------------------
// Encryption helpers — AES-256-GCM for storing gateway secrets at rest
// ---------------------------------------------------------------------------
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey() {
  const hex = process.env.PAYMENT_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('PAYMENT_ENCRYPTION_KEY must be a 64-char hex string (32 bytes)');
  }
  return Buffer.from(hex, 'hex');
}

export function encryptSecret(plaintext) {
  if (!plaintext) return null;
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  // Format: iv:authTag:ciphertext
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decryptSecret(encrypted) {
  if (!encrypted) return null;
  const key = getEncryptionKey();
  const [ivHex, authTagHex, ciphertext] = encrypted.split(':');
  if (!ivHex || !authTagHex || !ciphertext) {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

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
registerGateway('razorpay', {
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
});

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
// PhonePe implementation (REST API, no SDK)
// ---------------------------------------------------------------------------
registerGateway('phonepe', {
  async createOrder(config, { amount, currency, receipt }) {
    const merchantId = config.merchantId;
    const saltKey = decryptSecret(config.saltKeyEncrypted);
    const saltIndex = config.saltIndex || 1;

    const payload = {
      merchantId,
      merchantTransactionId: receipt,
      merchantUserId: `MUID_${receipt}`,
      amount, // paise
      redirectUrl: `${process.env.PWA_URL || process.env.CLIENT_URL}/payment/callback`,
      redirectMode: 'REDIRECT',
      paymentInstrument: { type: 'PAY_PAGE' },
    };
    const base64Payload = Buffer.from(JSON.stringify(payload)).toString('base64');
    const checksum = crypto
      .createHash('sha256')
      .update(base64Payload + '/pg/v1/pay' + saltKey)
      .digest('hex') + '###' + saltIndex;

    const baseUrl = process.env.NODE_ENV === 'production'
      ? 'https://api.phonepe.com/apis/hermes'
      : 'https://api-preprod.phonepe.com/apis/pg-sandbox';

    const res = await fetch(`${baseUrl}/pg/v1/pay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VERIFY': checksum,
      },
      body: JSON.stringify({ request: base64Payload }),
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.message || 'PhonePe order creation failed');
    }
    return {
      gatewayOrderId: receipt,
      amount,
      currency,
      gatewayPublicKey: merchantId,
      redirectUrl: data.data?.instrumentResponse?.redirectInfo?.url,
    };
  },

  verifyPayment(config, { gatewayOrderId }) {
    // PhonePe uses callback verification — status check API
    const saltKey = decryptSecret(config.saltKeyEncrypted);
    const saltIndex = config.saltIndex || 1;
    const merchantId = config.merchantId;
    const path = `/pg/v1/status/${merchantId}/${gatewayOrderId}`;
    const checksum = crypto
      .createHash('sha256')
      .update(path + saltKey)
      .digest('hex') + '###' + saltIndex;

    // Return the checksum for the controller to use in status check
    return { checksum, path, merchantId };
  },
});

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
  else if (gateway === 'phonepe') gatewayPublicKey = pc.phonepe?.merchantId || null;
  else if (gateway === 'paytm') gatewayPublicKey = pc.paytm?.mid || null;

  return {
    onlinePaymentsEnabled: true,
    dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
    codEnabled: pc.codEnabled !== false,
    gateway,
    gatewayPublicKey,
  };
}
