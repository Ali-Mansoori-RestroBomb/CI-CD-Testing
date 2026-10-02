import { quickCreateRestaurant, getQuickStatus, QuickOnboardingError } from '../services/quickOnboarding.service.js';
import { normalizePhone } from '../utils/phone.js';

// Serialises quick-creates for the same phone inside one process, so a
// double-tap cannot pass the service's "phone already has a store" check twice.
// Across cluster workers this can still race (two stores, recoverable by root);
// the page also disables the button after the first click.
const inFlight = new Map();
async function withPhoneLock(phone, fn) {
  while (inFlight.has(phone)) await inFlight.get(phone).catch(() => {});
  const p = fn();
  inFlight.set(phone, p);
  try { return await p; } finally { inFlight.delete(phone); }
}

function loginBase() {
  return (process.env.LOGIN_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
}

/** POST /superadmin/restaurants/quick */
export async function quickCreate(req, res, next) {
  try {
    const phone = normalizePhone(req.body?.ownerPhone);
    const { restaurant, tableCount, password } = await withPhoneLock(phone, () =>
      quickCreateRestaurant(req.body || {}, { adminId: req.user.id })
    );
    await req.audit('restaurant.quick_created', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      after: { tableCount, slug: restaurant.slug, ownerPhone: restaurant.owner.phone },
    });
    const loginId = restaurant.owner.email || restaurant.owner.phone;
    res.status(201).json({
      restaurant: { _id: restaurant._id, name: restaurant.name, slug: restaurant.slug, plan: restaurant.plan },
      tables: { count: tableCount, qrPdfUrl: `/api/v1/superadmin/marketing-kits/${restaurant._id}/qr-pdfs` },
      credentials: {
        loginUrl: `${loginBase()}/login?u=${encodeURIComponent(loginId)}`,
        loginId,
        password,
        shownOnce: true,
      },
    });
  } catch (err) {
    if (err instanceof QuickOnboardingError) {
      return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    if (err?.code === 11000) return res.status(409).json({ error: 'Email already registered' });
    next(err);
  }
}

/** GET /superadmin/restaurants/quick/:id/status */
export async function quickStatus(req, res, next) {
  try {
    const s = await getQuickStatus(req.params.id);
    if (!s) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(s);
  } catch (err) {
    next(err);
  }
}
