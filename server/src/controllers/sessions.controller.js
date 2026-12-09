import Session from '../models/Session.js';
import Staff from '../models/Staff.js';
import StaffDeviceToken from '../models/StaffDeviceToken.js';
import { clearAuthCookie, AUTH_COOKIE, RIDER_COOKIE } from '../services/cookieAuth.js';

/** GET /api/v1/restaurants/sessions — all active sessions for the restaurant */
export async function listSessions(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const sessions = await Session.find({ restaurantId, isRevoked: false })
      .sort({ lastActive: -1 })
      .lean();

    // Gather staff names for staff sessions
    const staffIds = [...new Set(
      sessions.filter(s => s.userModel === 'Staff').map(s => s.userId.toString())
    )];
    const staffMap = {};
    if (staffIds.length) {
      const staffDocs = await Staff.find({ _id: { $in: staffIds } }, 'name role').lean();
      staffDocs.forEach(s => { staffMap[s._id.toString()] = s; });
    }

    const result = sessions.map(s => {
      const isOwner = s.userModel === 'Restaurant';
      const staff = !isOwner ? staffMap[s.userId.toString()] : null;
      return {
        sessionId: s._id.toString(),
        userId: s.userId.toString(),
        userName: isOwner ? 'Owner' : (staff?.name || 'Staff'),
        userRole: isOwner ? 'owner' : (staff?.role || 'staff'),
        browser: s.browser,
        os: s.os,
        deviceType: s.deviceType,
        ip: s.ip,
        lastActive: s.lastActive,
        createdAt: s.createdAt,
        isCurrentSession: s.tokenHash === req.tokenHash,
      };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/v1/restaurants/sessions/:sessionId — revoke one session */
export async function revokeSession(req, res, next) {
  try {
    const { sessionId } = req.params;
    const restaurantId = req.user.restaurantId;

    const session = await Session.findOne({ _id: sessionId, restaurantId });
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (session.tokenHash === req.tokenHash) {
      return res.status(403).json({ error: 'Cannot remove your own current session' });
    }

    session.isRevoked = true;
    session.revokedAt = new Date();
    await session.save();

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** POST /api/v1/restaurants/sessions/logout — revoke own current session */
export async function logoutSession(req, res, next) {
  try {
    if (!req.tokenHash) {
      clearAuthCookie(res, AUTH_COOKIE);
      clearAuthCookie(res, RIDER_COOKIE);
      return res.json({ success: true });
    }
    await Session.updateOne(
      { tokenHash: req.tokenHash },
      { isRevoked: true, revokedAt: new Date() }
    );
    // A logged-out phone must stop receiving pushes (staff app device tokens).
    await StaffDeviceToken.deleteMany({ sessionId: req.tokenHash });
    clearAuthCookie(res, AUTH_COOKIE);
    clearAuthCookie(res, RIDER_COOKIE);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/v1/restaurants/sessions — bulk revoke all sessions for a userId */
export async function revokeAllSessionsForUser(req, res, next) {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });

    const now = new Date();
    const restaurantId = req.user.restaurantId;
    const result = await Session.updateMany(
      { userId, restaurantId, isRevoked: false },
      { isRevoked: true, revokedAt: now }
    );

    res.json({ revokedCount: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}
