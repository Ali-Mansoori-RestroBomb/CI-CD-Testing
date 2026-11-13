import { createHash } from 'crypto';
import mongoose from 'mongoose';
import Admin from '../models/Admin.js';
import { verifyToken } from '../services/auth.service.js';
import { getActiveSession, touchLastActive } from '../services/authCache.js';
import { enforceModulePermissions, CUSTOM_ROLE } from './modulePermissions.middleware.js';
import { clearAuthCookie, AUTH_COOKIE, CMS_AUTH_COOKIE, RIDER_COOKIE } from '../services/cookieAuth.js';

/**
 * Admin tokens have no Session row to revoke, so without this a deactivated admin
 * keeps working until the token expires (8 h). One indexed _id read per admin
 * request — admin traffic is small — so deactivation takes effect at once.
 */
export async function isActiveAdmin(id) {
  if (!mongoose.isValidObjectId(id)) return false;
  const admin = await Admin.findById(id).select('isActive').lean();
  return admin?.isActive === true;
}

/**
 * Where a staff-app token (`app: 'staff'`, issued by a `client: 'staff_app'`
 * login with a 30-day life) may be used: the staff app's own routes, the
 * dashboard endpoints the app calls itself (client/src/api/staffApp.js — Ops
 * today/ticks/photo/tasks/cases, staff names, one day of the attendance
 * register) and sign-out, pinned to exactly `/restaurants/sessions/logout`
 * (a wider `sessions/*` would let the token reach any router mounted under
 * /restaurants with :restaurantId='sessions'). Sign-in never reaches
 * `authenticate`, and the app calls no other `/auth/*` route. Anything else is
 * a 403 (Ruling R29).
 * Case-insensitive and trailing-slash tolerant because Express routing is.
 */
const R = '/api/v1/restaurants/[^/]+';
const STAFF_APP_TOKEN_PATHS = [
  '/api/v1/restaurants/sessions/logout',
  `${R}/staff-app(/.*)?`,
  `${R}/ops/(today|photo)`,
  `${R}/ops/runs/[^/]+/entries/[^/]+(/undo)?`,
  `${R}/ops/tasks(/[^/]+(/(submit|review))?)?`,
  `${R}/ops/cases(/[^/]+/(decide|reverse))?`,
  `${R}/staff/names`,
  `${R}/hr/attendance/\\d{4}-\\d{2}-\\d{2}`,
].map((p) => new RegExp(`^${p}/?$`, 'i'));

export function staffAppTokenAllows(originalUrl) {
  const path = String(originalUrl || '').split('?')[0];
  return STAFF_APP_TOKEN_PATHS.some((re) => re.test(path));
}

export async function authenticate(req, res, next) {
  try {
    // Try cookie first, then fall back to Authorization header (backward compat for Socket.IO etc.)
    // A router may name a different session cookie (useCmsSession); this
    // request then reads and clears only that one.
    const sessionCookie = req.sessionCookie || AUTH_COOKIE;
    let token = req.cookies?.[sessionCookie];
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7);
      }
    }
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    let decoded;
    try {
      decoded = verifyToken(token);
    } catch {
      clearAuthCookie(res, sessionCookie);
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    // Session check — skip for superadmin/admin roles (they don't use Session model)
    const isAdmin = ['superadmin', 'root', 'support', 'sales'].includes(decoded.role);
    if (!isAdmin) {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      // PERF-005: cached for 30 s and flushed by every revoke path (see
      // services/authCache.js); lastActive is written at most once a minute.
      const session = await getActiveSession(tokenHash);
      if (!session) {
        return res.status(401).json({ error: 'Session revoked' });
      }
      touchLastActive(tokenHash);
      req.tokenHash = tokenHash;
    } else if (!(await isActiveAdmin(decoded.id))) {
      clearAuthCookie(res, sessionCookie);
      return res.status(401).json({ error: 'Account deactivated' });
    }

    if (decoded.app === 'staff' && !staffAppTokenAllows(req.originalUrl)) {
      return res.status(403).json({ error: 'This sign-in only works in the staff app' });
    }

    req.user = {
      id: decoded.id,
      email: decoded.email,
      // Staff display name (owner/manager/captain/etc.) — separate from
      // displayName below, which is platform-admin-only. Order punching
      // snapshots this so a printed bill can say who rang it up.
      name: decoded.name || null,
      // Platform admins only. This object is an explicit ALLOW-LIST, so a claim
      // absent here vanishes before any reader sees it — which is exactly how
      // groupPerms went missing and silently disabled the chain gate. Audit
      // trails read this to name the human instead of their email address.
      displayName: decoded.displayName || null,
      role: decoded.role,
      restaurantId: decoded.restaurantId || null,
      permissions: decoded.permissions || [],
      // Staff module ticks (#28). Deliberately a SEPARATE field from
      // `permissions`, which is the superadmin vocabulary — conflating two
      // permission namespaces is how subtle auth bugs get made.
      modulePerms: decoded.modulePerms || [],
      actingAs: decoded.actingAs || null,
      groupId: decoded.groupId || null,
      access: decoded.access || null,
      // Chain-executive claims. This object is an explicit ALLOW-LIST of
      // claims, so a claim that is signed into the token but not named here
      // silently vanishes before any gate reads it. Omitting these two made
      // enforceGroupPermissions see undefined ticks (fail-closed: every
      // executive 403'd off their own console), made isChainMember blind to
      // branch tokens, and made resumeGroup mint a group_owner token for a
      // returning member — the exact escalation this feature exists to close.
      groupPerms: decoded.groupPerms || [],
      groupMemberId: decoded.groupMemberId || null,
      // Chain tier (spec 2026-10-04). Without it every owner reads as an
      // executive — this object is an allow-list, see groupPerms above.
      chainTier: decoded.chainTier || null,
    };
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Router-level: authenticate this request from the CMS app's own session
 * cookie instead of the dashboard's. Mounted by the CMS routers so that
 * requirePermission and friends work unchanged beneath them.
 */
export function useCmsSession(req, res, next) {
  req.sessionCookie = CMS_AUTH_COOKIE;
  next();
}

export function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

export const requireOwner = [authenticate, authorize('owner')];
export const requireSuperadmin = [authenticate, authorize('superadmin', 'root')];
export const requireGroupOwner = [authenticate, authorize('group_owner')];

/**
 * Group context: a chain identity (owner OR executive member) with its own
 * session, OR an owner token acting as the group inside a branch.
 *
 * This only asks "are you in this chain at all" — every member passes it. What
 * they may then reach is enforceGroupPermissions' job, which is why that
 * middleware fails CLOSED where the per-outlet one fails open.
 */
export function requireGroupContext(req, res, next) {
  const u = req.user;
  const isChainIdentity = u?.role === 'group_owner' || u?.role === 'group_member';
  if (u?.groupId && (isChainIdentity || u.actingAs === 'group')) return next();
  return res.status(403).json({ error: 'Forbidden' });
}

/** Require user to have one of the roles and have restaurantId (for restaurant-scoped routes). */
export function requireRestaurantRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!req.user.restaurantId) return res.status(403).json({ error: 'Forbidden' });

    // A from-scratch custom role (#28) has no built-in role beneath it, so there
    // is nothing here to match. The decision is deferred to
    // enforceModulePermissions, which for this role runs as a strict ALLOW-LIST:
    // only what the owner ticked, and unmapped paths are refused.
    //
    // The one thing it can never inherit is an owner-only route. Passing those
    // through would let a ticked module hand out owner powers — the exact
    // widening this whole design exists to prevent.
    if (req.user.role === CUSTOM_ROLE) {
      const ownerOnly = roles.length === 1 && roles[0] === 'owner';
      if (ownerOnly) return res.status(403).json({ error: 'Forbidden' });
      return next();
    }

    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

export const requireOwnerOrManager = [authenticate, requireRestaurantRole('owner', 'manager'), enforceModulePermissions];
/** Owner only, scoped to their restaurant (enforces restaurantId at the middleware layer). */
export const requireRestaurantOwner = [authenticate, requireRestaurantRole('owner'), enforceModulePermissions];
export const requireOwnerOrAccountant = [authenticate, requireRestaurantRole('owner', 'accountant'), enforceModulePermissions];
export const requireOrdersTableMap = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'captain'), enforceModulePermissions];
export const requireKitchen = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen'), enforceModulePermissions];
/** Web push for staff (incl. captain/cashier for guest call alerts). */
export const requireStaffPushSubscribe = [
  authenticate,
  requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen', 'captain', 'cashier'),
];
/** Room service approval queue. Captain cannot touch dine-in kitchen orders. */
export const requireCaptain = [authenticate, requireRestaurantRole('owner', 'manager', 'captain'), enforceModulePermissions];
/** Billing-only: tables list, bill, invoice, close-session, bill-requests. Cashier can use these. */
export const requireBilling = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier'), enforceModulePermissions];
/** Table map data (active-by-table). Cashier can see table status / asked for bill. */
export const requireTableMapOrBilling = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'cashier', 'captain'), enforceModulePermissions];
/**
 * Cancelling a whole order or voiding a line.
 *
 * Deliberately narrower than requireTableMapOrBilling, which fronts the same
 * route file for punching/moving/rounds: a captain runs the floor and can
 * touch a running order every other way that guard allows, but writing off a
 * bill is a manager-level call, not a floor one.
 */
export const requireOrderCancel = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'cashier'), enforceModulePermissions];
/** Financial reports the accountant reviews (GST, shift summaries). P&L uses requireOwnerOrAccountant. Shift *close* stays owner/manager (operational). */
export const requireReports = [authenticate, requireRestaurantRole('owner', 'manager', 'accountant'), enforceModulePermissions];
/** Expense ledger read + record. Cashier and supervisor record petty cash; accountant reviews/records. Approve / void / settings stay owner(-or-manager). */
export const requireExpenseAccess = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier', 'supervisor', 'accountant'), enforceModulePermissions];

/**
 * Punching an order at a counter, and printing it.
 *
 * Cashier is included: at a counter the same person takes the order and settles
 * it, so Fast POS without them made no sense. Deliberately a NARROW guard
 * rather than widening requireOrdersTableMap, which also fronts waitlist,
 * riders and offers across seven route files — none of which a cashier needs.
 */
export const requirePosPunch = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'cashier', 'captain'), enforceModulePermissions];

/**
 * Speaking to Chotu: POST /pos/voice/utterance — the web app's one global mic
 * and the Chotu phone both post every utterance here, whoever is signed in.
 *
 * The floor guard plus the kitchen (#265). The controller already picks the
 * chef's grammar from the role (C3, surfaceForRole) and scope.js decides what
 * a chef may ask or do; the route guard was the only thing still assuming a
 * chef never speaks, and it 403'd every kitchen utterance — including the
 * chef's "ho gaya" answer to Chotu's own "ready hai?". Hearing is not acting:
 * every write a voice action leads to still goes through its own route guard.
 */
export const requireVoiceSpeaker = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'captain', 'kitchen'), enforceModulePermissions];

/** Reading the open drawer and the day's report. */
export const requireCashDrawerView = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier', 'supervisor'), enforceModulePermissions];

/**
 * Opening, closing and correcting a shift.
 *
 * Supervisor runs a shift on the floor, so view-only would be half a page.
 * Cashier stays out on purpose — they record against the drawer, they do not
 * decide when it opens or what it closes at.
 */
export const requireCashDrawerOps = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor'), enforceModulePermissions];

/** Stock, recipes and purchasing. Cashier included — they do the counts. */
export const requireInventoryAccess = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier'), enforceModulePermissions];
/** Order list + status transitions: shared by the KDS (kitchen/supervisor) and the QSR counter (cashier collects → advances the order). */
export const requireOrdersOps = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain'), enforceModulePermissions];

/**
 * Daily operations checklist: viewing today's run and ticking a task.
 *
 * Wider than every other export above on purpose — building a process
 * (`requireOwnerOrManager`, in ops.routes.js's `buildGate`) is owner/manager
 * work, but DOING the checklist is not: the cashier counts the register, the
 * kitchen preps stock, a captain runs the floor. This lists every non-custom
 * `Staff.role` (see `STAFF_ROLES` in models/OpsProcess.js, which a task's
 * `assignee.role` can already be set to) plus `owner` — anyone a task could
 * be assigned to must be able to reach the endpoint that completes it, or
 * assignment is decoration. A from-scratch custom role still goes through
 * `enforceModulePermissions`'s strict allow-list, same as every other gate
 * here — narrowing access is that layer's job, not this one's.
 */
export const requireOpsAccess = [
  authenticate,
  requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'),
  enforceModulePermissions,
];

/**
 * Utility bills (bills.routes.js): viewing the calendar, editing one month's
 * amount/date and marking a bill paid. Owner/manager, plus a custom role with
 * the `bills` tick (requireRestaurantRole defers that role to the allow-list).
 * Template changes, unpay and skip use `requireRestaurantOwner` instead.
 */
export const requireBillsAccess = [authenticate, requireRestaurantRole('owner', 'manager'), enforceModulePermissions];

/** Any authenticated user with restaurantId (for GET /me). */
export function requireRestaurantAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  // This guard has no role check by design — but a device principal (see
  // deviceAuth.middleware.js's kds_device and hrKioskAuth.middleware.js's
  // hr_kiosk) satisfies `req.user` + `restaurantId` same as any staff role, and
  // this is the shared export behind requireRestaurant, which fronts routes
  // (settings, menu, reports, register) far outside either device's intended
  // narrow route surface. Explicit deny rather than relying on the device never
  // reaching this guard — that stops being true the moment a future route
  // mounts one of those device middlewares ahead of one of these.
  if (req.user.role === 'kds_device' || req.user.role === 'hr_kiosk') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!req.user.restaurantId) return res.status(403).json({ error: 'Forbidden' });
  next();
}
export const requireRestaurant = [authenticate, requireRestaurantAuth, enforceModulePermissions];

/** Call in controllers: ensure req.user can access this restaurant with one of the roles. Returns restaurantId or throws 403. */
export function assertRestaurantAccess(req, allowedRoles) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  if (!allowedRoles.includes(req.user.role)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** For rider-scoped routes: verify JWT and require role === 'rider'. Attach riderId, restaurantId. */
export function authenticateRider(req, res, next) {
  // Try cookie first, then fall back to Authorization header
  let token = req.cookies?.[RIDER_COOKIE];
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    }
  }
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const decoded = verifyToken(token);
    if (decoded.role !== 'rider') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = {
      id: decoded.id ?? decoded.riderId,
      riderId: decoded.riderId ?? decoded.id,
      restaurantId: decoded.restaurantId || null,
      role: 'rider',
    };
    next();
  } catch (err) {
    clearAuthCookie(res, RIDER_COOKIE);
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRider(req, res, next) {
  if (!req.user || req.user.role !== 'rider' || !req.user.riderId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

export const requireRiderAuth = [authenticateRider, requireRider];

/**
 * Role check for admin routes (root / support / sales).
 * Use in combination with authenticate: [authenticate, requireRole('root')]
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// Pre-composed admin middleware
export const requireAnyAdmin = [authenticate, requireRole('root', 'support', 'sales')];
export const requireRootAdmin = [authenticate, requireRole('root')];
export const requireRootOrSupport = [authenticate, requireRole('root', 'support')];
export const requireRootOrSales = [authenticate, requireRole('root', 'sales')];

/**
 * Permission-based access for admin routes.
 * Root role bypasses all permission checks.
 * Other admins need the specific permission in their JWT permissions array.
 */
export function requirePermission(...perms) {
  return [authenticate, (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    // Only admin roles can access permission-gated routes
    const ADMIN_ROLES = ['root', 'support', 'sales'];
    if (!ADMIN_ROLES.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    // Root bypasses all permission checks
    if (req.user.role === 'root') return next();
    // Check if user has at least one of the required permissions
    const userPerms = req.user.permissions || [];
    const hasPermission = perms.some((p) => userPerms.includes(p));
    if (!hasPermission) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  }];
}
