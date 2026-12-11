import { quickCreateRestaurant, getQuickStatus, resetOwnerPassword as resetOwnerPasswordSvc, QuickOnboardingError } from '../services/quickOnboarding.service.js';
import Restaurant from '../models/Restaurant.js';
import { generateQRPdf } from '../services/qr.service.js';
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

export function tableQrPdfUrl(restaurantId) {
  return `/api/v1/superadmin/restaurants/${restaurantId}/table-qrs.pdf`;
}

/**
 * The one-time credentials response, shared by quick-create and reset. The
 * plaintext password appears here and nowhere else; `no-store` keeps it out of
 * browser and proxy caches.
 */
function sendCredentials(res, status, { restaurant, tableCount, password }, extraRestaurant = {}) {
  const loginId = restaurant.owner?.email || restaurant.owner?.phone;
  res.set('Cache-Control', 'no-store');
  return res.status(status).json({
    restaurant: { _id: restaurant._id, name: restaurant.name, slug: restaurant.slug, ...extraRestaurant },
    tables: { count: tableCount, qrPdfUrl: tableQrPdfUrl(restaurant._id) },
    credentials: {
      loginUrl: `${loginBase()}/login?u=${encodeURIComponent(loginId)}`,
      loginId,
      password,
      shownOnce: true,
    },
  });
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
    return sendCredentials(res, 201, { restaurant, tableCount, password }, { plan: restaurant.plan });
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

/** POST /superadmin/restaurants/:restaurantId/reset-owner-password */
export async function resetOwnerPassword(req, res, next) {
  try {
    const out = await resetOwnerPasswordSvc(req.params.restaurantId);
    if (!out) return res.status(404).json({ error: 'Restaurant not found' });
    // Audit names the store only — never the password or its hash.
    await req.audit('restaurant.owner_password_reset', 'restaurant', 'restaurant', out.restaurant._id, out.restaurant.name, {
      after: { mustChangePassword: true, sessionsRevoked: true },
    });
    return sendCredentials(res, 200, out);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/restaurants/:restaurantId/table-qrs.pdf — the per-table QR sheet, same as the owner's Tables page. */
export async function tableQrsPdf(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('name slug').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const buffer = await generateQRPdf(restaurantId, restaurant.name, restaurant.slug);
    if (!buffer) return res.status(404).json({ error: 'No tables found. Add tables first.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="tableos-qr-${restaurant.name.replace(/[^a-z0-9]/gi, '-')}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}
