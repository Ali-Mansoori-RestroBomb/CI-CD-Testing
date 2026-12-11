
import ChotuNote from '../../../models/ChotuNote.js';

const TRIAL_DAYS = 30;

export const trialExpirySource = {
  key: 'trial-expiry',
  slots: ['sweep'],
  minTier: 'light',

  async collect({ restaurant, now }) {
    const trialEndsAt = restaurant?.plan?.chotuTrialEndsAt
      ? new Date(restaurant.plan.chotuTrialEndsAt)
      : null;

    if (!trialEndsAt || !Number.isFinite(trialEndsAt.getTime())) {
      return [];
    }

    if (now < trialEndsAt) return [];

    const existing = await ChotuNote.exists({
      restaurantId: restaurant._id,
      staffId: restaurant._id,
      source: 'trial-expiry',
      dedupeKey: 'chotu-trial-ended',
    });

    if (existing) return [];

    return [{
      staffId: restaurant._id,
      role: 'owner',
      kind: 'alert',
      topic: 'chotu_trial',
      severity: 'info',
      title: 'Chotu trial completed',
      body: 'Aapka Chotu ka 30-day trial khatam ho gaya hai. Light Chotu ab bhi available hai. Full Chotu ke liye Growth plan par upgrade karein.',
      screen: null,
      deepLink: '/chotu',
      facts: { trialDays: TRIAL_DAYS, trialEndsAt },
      dedupeKey: 'chotu-trial-ended',
    }];
  },
};

export default trialExpirySource;
