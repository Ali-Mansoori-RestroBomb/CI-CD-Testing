import Voucher from '../models/Voucher.js';
import { generateShortCode } from '../utils/shortCode.js';

const CODE_RETRIES = 5;

/**
 * Issue a Marketing Kit voucher. Retries on code collision (unique {restaurantId, code}).
 * Throws err.status=409 when a follow voucher already exists for this phone+restaurant.
 */
export async function issueVoucher({
  restaurantId,
  phone = '',
  customerId = null,
  source,
  rewardText = '',
  tier = 'common',
  expiresInDays = 30,
}) {
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  for (let attempt = 0; attempt < CODE_RETRIES; attempt++) {
    try {
      return await Voucher.create({
        restaurantId,
        phone,
        customerId: customerId || undefined,
        code: generateShortCode(),
        source,
        tier,
        rewardText,
        expiresAt,
      });
    } catch (err) {
      if (err?.code === 11000) {
        // Which unique index collided? Follow-claim dup → 409; code dup → retry.
        const keys = Object.keys(err.keyPattern || {});
        if (keys.includes('source')) {
          // Return the voucher they already have so the customer can still see + redeem its code.
          const existing = await Voucher.findOne({ restaurantId, phone, source }).lean();
          const dup = new Error('Already claimed');
          dup.status = 409;
          dup.voucher = existing || null;
          throw dup;
        }
        continue;
      }
      throw err;
    }
  }
  const exhausted = new Error('Could not generate a unique voucher code');
  exhausted.status = 500;
  throw exhausted;
}
