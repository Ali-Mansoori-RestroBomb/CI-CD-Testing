import { createHash } from 'crypto';
import { verifyToken } from '../services/auth.service.js';
import PrintRelayKey from '../models/PrintRelayKey.js';
import Session from '../models/Session.js';
import { clearAuthCookie, AUTH_COOKIE, RIDER_COOKIE } from '../services/cookieAuth.js';

export async function authenticate(req, res, next) {
  try {
    // Try cookie first, then fall back to Authorization header (backward compat for Socket.IO etc.)
    let token = req.cookies?.[AUTH_COOKIE];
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
      clearAuthCookie(res, AUTH_COOKIE);
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    // Session check — skip for superadmin/admin roles (they don't use Session model)
    const isAdmin = ['superadmin', 'root', 'support', 'sales'].includes(decoded.role);
    if (!isAdmin) {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const session = await Session.findOne({ tokenHash }).lean();
      if (!session || session.isRevoked) {
        return res.status(401).json({ error: 'Session revoked' });
      }
      // Fire-and-forget lastActive update
      Session.updateOne({ tokenHash }, { lastActive: new Date() }).catch(() => {});
      req.tokenHash = tokenHash;
    }

    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: decoded.role,
      restaurantId: decoded.restaurantId || null,
      permissions: decoded.permissions || [],
    };
    next();
  } catch (err) {
    next(err);
  }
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

/** Require user to have one of the roles and have restaurantId (for restaurant-scoped routes). */
export function requireRestaurantRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!req.user.restaurantId) return res.status(403).json({ error: 'Forbidden' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

export const requireOwnerOrManager = [authenticate, requireRestaurantRole('owner', 'manager')];
export const requireOrdersTableMap = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor')];
export const requireKitchen = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen')];
/** Web push for staff (incl. captain/cashier for guest call alerts). */
export const requireStaffPushSubscribe = [
  authenticate,
  requireRestaurantRole('owner', 'manager', 'supervisor', 'kitchen', 'captain', 'cashier'),
];
/** Room service approval queue. Captain cannot touch dine-in kitchen orders. */
export const requireCaptain = [authenticate, requireRestaurantRole('owner', 'manager', 'captain')];
/** Billing-only: tables list, bill, invoice, close-session, bill-requests. Cashier can use these. */
export const requireBilling = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier')];
/** Table map data (active-by-table). Cashier can see table status / asked for bill. */
export const requireTableMapOrBilling = [authenticate, requireRestaurantRole('owner', 'manager', 'supervisor', 'cashier')];

/** Any authenticated user with restaurantId (for GET /me). */
export function requireRestaurantAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  if (!req.user.restaurantId) return res.status(403).json({ error: 'Forbidden' });
  next();
}
export const requireRestaurant = [authenticate, requireRestaurantAuth];

/**
 * Same as JWT restaurant auth, or Bearer token = print relay key (rbpr_…) for GET/PATCH print-jobs.
 */
export async function authenticateRestaurantOrPrintRelay(req, res, next) {
  // Try cookie first for JWT, then fall back to Authorization header
  let token = req.cookies?.[AUTH_COOKIE];
  const authHeader = req.headers.authorization;
  const headerToken = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.slice(7).trim() : '';

  if (!token) {
    token = headerToken;
  }
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Print relay keys (rbpr_…) only come from Authorization header, never cookies
  const isPrintRelayKey = headerToken && headerToken.startsWith('rbpr_');

  if (!isPrintRelayKey) {
    try {
      const decoded = verifyToken(token);
      req.user = {
        id: decoded.id,
        email: decoded.email,
        role: decoded.role,
        restaurantId: decoded.restaurantId || null,
      };
      if (!req.user.restaurantId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      return next();
    } catch {
      /* not a valid JWT — fall through to print relay check */
    }
  }

  // Print relay key check (from header only)
  if (headerToken) {
    try {
      const hash = createHash('sha256').update(headerToken, 'utf8').digest('hex');
      const doc = await PrintRelayKey.findOne({ keyHash: hash });
      if (!doc) {
        return res.status(401).json({ error: 'Invalid or expired token' });
      }
      req.user = {
        id: null,
        email: null,
        role: 'print_relay',
        restaurantId: doc.restaurantId.toString(),
      };
      doc.lastUsedAt = new Date();
      doc.save().catch(() => {});
      return next();
    } catch (err) {
      return next(err);
    }
  }

  return res.status(401).json({ error: 'Invalid or expired token' });
}

export const requireRestaurantOrPrintRelay = [authenticateRestaurantOrPrintRelay, requireRestaurantAuth];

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
