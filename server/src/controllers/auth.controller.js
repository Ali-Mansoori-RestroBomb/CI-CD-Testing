import crypto from 'crypto';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Admin from '../models/Admin.js';
import Staff, { normalizeStaffPhone } from '../models/Staff.js';
import GroupMember from '../models/GroupMember.js';
import { GROUP_MEMBER_ROLE } from '../middleware/groupPermissions.middleware.js';
import CustomRole from '../models/CustomRole.js';
import AuditLog from '../models/AuditLog.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { hashPassword, comparePassword, signToken, generateOtp, DEFAULT_JWT_EXPIRY_MS, expiryToMs } from '../services/auth.service.js';
import { isEmailConfigured, sendPasswordResetOtp } from '../services/email.service.js';
import { applySegmentTemplate } from '../config/plans.js';
import { normalizePhoneForLookup } from '../models/Customer.js';
import { normalizePhone } from '../utils/phone.js';
import { ownerEmailRegexExact } from '../utils/ownerEmail.js';
import { UAParser } from 'ua-parser-js';
import Session from '../models/Session.js';
import { setAuthCookie, AUTH_COOKIE, CMS_AUTH_COOKIE } from '../services/cookieAuth.js';
import { isCmsOnlyAdmin, canUseCms } from '../services/cmsAccess.js';

function hashOtp(otp) {
  return crypto.createHash('sha256').update(otp + (process.env.JWT_SECRET || '')).digest('hex');
}

/** Dummy bcrypt hash for constant-time comparison when user not found (mitigates timing attacks). */
const DUMMY_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

/** Shape-check for an id arriving from the client, before it reaches a query. */
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

function ownerOnboardingPhaseDoc(doc) {
  if (!doc?.onboarding?.phase) return 'live';
  return doc.onboarding.phase;
}

function parseDevice(userAgent) {
  const parser = new UAParser(userAgent || '');
  const browser = parser.getBrowser();
  const os = parser.getOS();
  const device = parser.getDevice();
  const deviceType =
    device.type === 'mobile' ? 'Mobile'
    : device.type === 'tablet' ? 'Tablet'
    : 'Desktop';
  const browserName = [browser.name, browser.version?.split('.')[0]].filter(Boolean).join(' ') || 'Unknown';
  const osName = [os.name, os.version].filter(Boolean).join(' ') || 'Unknown';
  return { browser: browserName, os: osName, deviceType };
}

async function createSession(token, userId, userModel, restaurantId, req) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const { browser, os, deviceType } = parseDevice(req.headers['user-agent']);
  const ip = req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || '';
  // Two sign-ins inside the same second produce a byte-identical JWT — same
  // payload, same `iat` — so this has to upsert. A plain insert collides on the
  // unique tokenHash and 500s a login that was otherwise perfectly valid.
  // Re-issuing the same token IS the same session, so reviving the row is right.
  await Session.updateOne(
    { tokenHash },
    {
      $set: {
        userId, userModel, restaurantId, browser, os, deviceType, ip,
        lastActive: new Date(), isRevoked: false, revokedAt: null,
      },
    },
    { upsert: true }
  );
}

export async function register(req, res, next) {
  try {
    const { ownerName, phone, password, restaurantName, segment, email } = req.body;

    if (!ownerName || !phone || !password || !restaurantName) {
      return res.status(400).json({
        error: 'Missing required fields: ownerName, phone, password, restaurantName',
      });
    }

    const phoneNorm = normalizePhoneForLookup(phone);
    if (!phoneNorm) {
      return res.status(400).json({ error: 'Valid phone required' });
    }

    // The signup form has always collected an email; this used to throw it away
    // and store a phone-derived placeholder instead. The owner was left holding
    // an address they had never seen, so once the signup token expired they
    // could sign in with neither the email they typed nor — because the login
    // field is validated as an email — their phone. The placeholder survives as
    // the fallback for signups that genuinely supply no email.
    const emailTyped = String(email ?? '').trim();
    if (emailTyped && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTyped)) {
      return res.status(400).json({ error: 'Valid email required' });
    }

    const existingPhone = await Restaurant.findOne({
      $or: [{ 'owner.phone': phone.trim() }, { 'owner.phone': phoneNorm }],
    });
    if (existingPhone) {
      return res.status(409).json({ error: 'Phone number already registered' });
    }

    const passwordHash = await hashPassword(password);
    const baseSlug = slugify(restaurantName) || 'restaurant';
    const slug = await ensureUniqueSlug(baseSlug);

    let plan = { tier: 'starter', isActive: false };
    const validSegments = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'];
    const segmentVal = validSegments.includes(segment) ? segment : null;

    if (segmentVal) {
      const templateKey =
        segmentVal === 'cloud_kitchen'
          ? 'cloud_starter'
          : segmentVal === 'qsr'
            ? 'qsr_starter'
            : segmentVal === 'cafe'
              ? 'cafe_starter'
              : null;
      if (templateKey) {
        const template = applySegmentTemplate(templateKey);
        if (template) {
          plan = { tier: template.tier, isActive: false, featureOverrides: template.featureOverrides || {} };
        }
      }
    }

    const ownerEmail = emailTyped || `u${phoneNorm}@placeholder.restrobomb.com`;
    const emailDup = await Restaurant.findOne({ 'owner.email': ownerEmailRegexExact(ownerEmail) });
    if (emailDup) {
      return res.status(409).json({
        error: emailTyped ? 'Email already registered' : 'Phone number already registered',
      });
    }

    const restaurant = await Restaurant.create({
      name: restaurantName,
      slug,
      owner: {
        name: ownerName,
        email: ownerEmail,
        phone: phoneNorm,
        passwordHash,
      },
      segment: segmentVal,
      flags: (segmentVal === 'cafe' || segmentVal === 'qsr') ? { spotMapOrdering: true } : {},
      plan,
      onboarding: {
        phase: 'menu',
        completedSteps: ['restaurant'],
      },
    });

    const token = signToken({
      id: restaurant._id.toString(),
      restaurantId: restaurant._id.toString(),
      email: restaurant.owner.email,
      role: 'owner',
    });
    await createSession(token, restaurant._id, 'Restaurant', restaurant._id, req);
    setAuthCookie(res, AUTH_COOKIE, token, DEFAULT_JWT_EXPIRY_MS);
    res.status(201).json({
      user: {
        id: restaurant._id,
        restaurantId: restaurant._id,
        email: restaurant.owner.email,
        role: 'owner',
      },
      onboardingPhase: 'menu',
    });
  } catch (err) {
    next(err);
  }
}

// Roles the login screen may send as a hint. 'accountant' was missing, so an
// accountant's chip silently fell back to 'owner'. The token itself is always
// issued from staff.role in the DB, so this only affects the hint — but a list
// that disagrees with the UI is a trap for the next person.
// The staff phone app keeps a person signed in for a month (spec 2026-10-23) —
// a counter tablet re-login every 24h is tolerable, a phone one is not. Only
// `client: 'staff_app'` gets it; the dashboard keeps DEFAULT_JWT_EXPIRY.
const STAFF_APP_JWT_EXPIRY = '30d';
const STAFF_APP_REFUSAL = 'This app is for team members — use the dashboard';

const RESTAURANT_ROLES = ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];

/**
 * The CONSOLE JWT claims for any chain identity — owner or executive (spec
 * 2026-10-04 §4.2). The tier comes only from the row's immutable isOwner, so an
 * executive's token can never say group_owner or chainTier 'owner'.
 */
export function buildGroupMemberToken(member) {
  const owner = member.isOwner === true;
  return {
    id: String(member._id),
    role: owner ? 'group_owner' : GROUP_MEMBER_ROLE,
    groupId: String(member.groupId),
    restaurantId: null,
    chainTier: owner ? 'owner' : 'member',
    // Owners bypass the chain tick layer; their row stores no ticks anyway.
    groupPerms: owner ? [] : (member.permissions || []),
    email: member.email,
  };
}

export async function login(req, res, next) {
  try {
    const { email, password, role: requestedRole } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }
    const isStaffApp = req.body.client === 'staff_app';
    const roleHint = requestedRole && RESTAURANT_ROLES.includes(requestedRole) ? requestedRole : 'owner';

    // One field, either identity. The chip is a hint about which tab the user
    // clicked, never a gate — it used to suppress the phone lookup unless the
    // tab happened to say "owner", so an owner on the wrong tab could not sign
    // in with their number at all.
    let restaurant = await Restaurant.findOne({ 'owner.email': ownerEmailRegexExact(email) });
    let ownerMatch = false;
    if (restaurant) {
      ownerMatch = await comparePassword(password, restaurant.owner?.passwordHash || DUMMY_HASH);
    } else {
      // Strips +91 / leading 0 so a formatted number finds the 10-digit stored one
      // (utils/phone.js). Customer.normalizePhoneForLookup is digits-only — NOT the
      // same function — and is kept as an alternative for rows stored that way.
      const phoneNorm = normalizePhone(email);
      const phoneDigits = normalizePhoneForLookup(email);
      if (phoneNorm) {
        // A phone is NOT unique across restaurants — owners of two branches
        // share one number, and prod has three such groups (9 Teas Cafe and
        // Vasai among them). findOne returned an arbitrary row, so signing in by
        // number could drop someone into the wrong branch with no sign that it
        // had happened. Check every candidate and refuse when more than one
        // answers to the password, exactly as the staff path does.
        const candidates = await Restaurant.find({
          $or: [{ 'owner.phone': phoneNorm }, { 'owner.phone': phoneDigits }, { 'owner.phone': email.trim() }],
        }).limit(10);
        const matches = [];
        for (const c of candidates) {
          if (await comparePassword(password, c.owner?.passwordHash || DUMMY_HASH)) matches.push(c);
        }
        if (matches.length > 1) {
          return res.status(409).json({
            error: 'This number is registered to more than one restaurant. Please sign in with your email.',
            code: 'OWNER_PHONE_AMBIGUOUS',
          });
        }
        if (matches.length === 1) { restaurant = matches[0]; ownerMatch = true; }
        else if (!candidates.length) await comparePassword(password, DUMMY_HASH); // constant-time miss
      }
    }
    if (restaurant && ownerMatch) {
      // Refused AFTER the password matched, so the copy is not an account oracle.
      if (isStaffApp) return res.status(403).json({ error: STAFF_APP_REFUSAL });
      // The chip is a hint, not a gate. Staff have been issued their token from
      // the DB role for a while — and the screen says as much — but an owner who
      // left the tab on "Manager" was still turned away, so the promise on the
      // page was only half true.
      const token = signToken({
        id: restaurant._id.toString(),
        restaurantId: restaurant._id.toString(),
        email: restaurant.owner.email,
        role: 'owner',
      });
      // Track last owner login
      if (restaurant) {
        Restaurant.updateOne(
          { _id: restaurant._id },
          { $set: { ownerLastLoginAt: new Date() } }
        ).catch(() => {});
        // First owner sign-in, stamped once — drives the admin's "Owner signed in".
        // Awaited (one indexed write) so the stamp is deterministic.
        await Restaurant.updateOne(
          { _id: restaurant._id, 'onboarding.firstOwnerLoginAt': { $exists: false } },
          { $set: { 'onboarding.firstOwnerLoginAt': new Date() } }
        );
      }
      await createSession(token, restaurant._id, 'Restaurant', restaurant._id, req);
      setAuthCookie(res, AUTH_COOKIE, token, DEFAULT_JWT_EXPIRY_MS);
      return res.json({
        user: {
          id: restaurant._id,
          restaurantId: restaurant._id,
          email: restaurant.owner.email,
          role: 'owner',
        },
        onboardingPhase: ownerOnboardingPhaseDoc(restaurant),
        // An admin generated this password and has seen it. Skippable; asked
        // again on every login until changed.
        mustChangePassword: restaurant.owner?.mustChangePassword === true,
        quickOnboardingPending: restaurant.onboarding?.source === 'admin_quick'
          && restaurant.onboarding?.phase === 'menu',
      });
    }

    // Staff are unique per {restaurantId, email}, not globally — one person
    // legitimately holds an account at several branches of a chain. So the
    // email alone does not identify the account; the PASSWORD says which branch.
    // Matching whichever document Mongo returned first left every branch but
    // one unreachable, and could drop someone into the wrong tenant entirely.
    // A team member signs in with whichever they were given — a phone, an
    // email, or either if they have both. One field on screen, both matched
    // here, so nobody has to know which kind of account they were set up with.
    const typedPhone = normalizeStaffPhone(email);
    const staffIdentity = [{ email: email.trim().toLowerCase() }];
    if (typedPhone) staffIdentity.push({ phone: typedPhone });

    const candidates = await Staff.find({ $or: staffIdentity })
      .sort({ createdAt: 1 })
      // Bounded so one sign-in can never fan out into an unbounded run of
      // bcrypt comparisons. No real chain comes near this.
      .limit(10);

    const matches = [];
    for (const candidate of candidates) {
      if (await comparePassword(password, candidate.passwordHash)) matches.push(candidate);
    }
    // Same constant-time cost as a hit, so a miss cannot be timed. (When there
    // ARE candidates the loop above has already paid it.)
    if (!candidates.length) await comparePassword(password, DUMMY_HASH);

    // Chain identities — owners AND executives (spec 2026-10-04) — resolve
    // after restaurant owners and staff. assertIdentityFree keeps chain and
    // branch identities disjoint, so the order never decides between two
    // accounts. Not gated on roleHint: the chip is a hint, never a gate.
    if (!matches.length) {
      const typedEmail = email.trim().toLowerCase();
      const memberIdentity = [{ email: typedEmail }];
      if (typedPhone) memberIdentity.push({ phone: typedPhone });
      const member = await GroupMember.findOne({ $or: memberIdentity, isActive: true });
      if (member && (await comparePassword(password, member.passwordHash))) {
        const chain = await RestaurantGroup.findById(member.groupId).select('isActive').lean();
        if (!chain || chain.isActive === false) return res.status(403).json({ error: 'Account deactivated.' });
        if (isStaffApp) return res.status(403).json({ error: STAFF_APP_REFUSAL });
        const claims = buildGroupMemberToken(member);
        const token = signToken(claims);
        await createSession(token, member._id, 'RestaurantGroup', null, req);
        setAuthCookie(res, AUTH_COOKIE, token, DEFAULT_JWT_EXPIRY_MS);
        GroupMember.updateOne({ _id: member._id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});
        return res.json({
          kind: 'group',
          user: {
            id: member._id,
            role: claims.role,
            groupId: member.groupId,
            email: member.email,
            name: member.name,
            title: member.title,
          },
        });
      }
    }

    if (!matches.length) return res.status(401).json({ error: 'Invalid email or password' });

    const usable = matches.filter((m) => m.isActive !== false);
    // Every match is switched off — say so, rather than "wrong password".
    if (!usable.length) {
      return res.status(403).json({ error: 'Account deactivated. Contact your manager.' });
    }

    // Unreachable once the partial unique index on { email } is in place — one
    // live account per address is the rule now, and moving branches is a
    // transfer rather than a second account. Kept as a guard because the index
    // has to be built by a migration: on a database where that has not run yet,
    // refusing is the only honest answer. Silently taking one would be the
    // original bug back again, dropping someone into a branch at random.
    if (usable.length > 1) {
      return res.status(409).json({
        error: 'This email has more than one active account. Ask your owner to sort it out.',
        code: 'STAFF_EMAIL_AMBIGUOUS',
      });
    }

    const staff = usable[0];
    // A linked role preset supplies the permissions unless this member has their
    // own override (#28). Resolved at sign-in, so editing a preset reaches
    // everyone on it once their (revoked) session forces a fresh login.
    let modulePerms = staff.permissions?.length ? staff.permissions : undefined;
    if (!modulePerms && staff.customRoleId) {
      const preset = await CustomRole.findById(staff.customRoleId).select('permissions').lean();
      if (preset?.permissions?.length) modulePerms = preset.permissions;
    }

    // Issuer token.role from DB — do not require the UI "Log in as" chip to match (managers often left it on Owner).
    const token = signToken({
      id: staff._id.toString(),
      restaurantId: staff.restaurantId.toString(),
      email: staff.email,
      role: staff.role,
      // So a captain's bill line and the POS header can name them without an
      // extra lookup on every request. Rides in the token like modulePerms —
      // a renamed staff member gets it on next sign-in, not retroactively.
      name: staff.name || null,
      // Module ticks ride in the token (#28). Editing them revokes this staff's
      // sessions, so a narrowed member is re-issued a token on next sign-in
      // rather than keeping stale access.
      modulePerms,
      // Scopes the 30-day app token to the staff app's own routes (Ruling R29,
      // `authenticate`): a token lifted off a phone must not be a month-long
      // dashboard login.
      ...(isStaffApp ? { app: 'staff' } : {}),
    }, isStaffApp ? STAFF_APP_JWT_EXPIRY : undefined);
    await createSession(token, staff._id, 'Staff', staff.restaurantId, req);
    setAuthCookie(res, AUTH_COOKIE, token, isStaffApp ? expiryToMs(STAFF_APP_JWT_EXPIRY) : DEFAULT_JWT_EXPIRY_MS);
    return res.json({
      user: {
        id: staff._id,
        restaurantId: staff.restaurantId,
        email: staff.email,
        role: staff.role,
        name: staff.name || null,
        permissions: modulePerms,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * The platform-admin sign-in body, shared by the superadmin dashboard and the
 * website CMS app. The two differ only in who they admit (`gate`) and in the
 * legacy permission backfill, which must never run for the CMS: it would grant
 * platform modules to an account that was meant to have none.
 *
 * `gate(admin)` returns null to admit, or the 403 message to refuse. It runs
 * after the password and active checks and before anything is written, so a
 * refused sign-in records nothing.
 */
async function adminLogin(req, res, next, { gate, backfillPermissions, cookieName = AUTH_COOKIE }) {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const admin = await Admin.findOne({
      $or: [{ username }, { email: username }],
    });

    // Lockout check
    if (admin?.lockedUntil && new Date() < new Date(admin.lockedUntil)) {
      const minutesLeft = Math.ceil((new Date(admin.lockedUntil) - new Date()) / 60000);
      return res.status(429).json({
        error: `Account locked. Try again in ${minutesLeft} minute(s).`,
      });
    }

    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const match = await comparePassword(password, admin.passwordHash);
    if (!match) {
      const attempts = (admin.failedLoginAttempts || 0) + 1;
      const update =
        attempts >= 5
          ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + 15 * 60 * 1000) }
          : { failedLoginAttempts: attempts };
      await Admin.updateOne({ _id: admin._id }, { $set: update });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!admin.isActive) {
      return res.status(403).json({ error: 'Account deactivated. Contact root admin.' });
    }

    const refusal = gate(admin);
    if (refusal) {
      return res.status(403).json({ error: refusal });
    }

    // Reset lockout on success
    await Admin.updateOne(
      { _id: admin._id },
      { $set: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } }
    );

    // Backfill permissions for existing admins that were created before the permissions feature
    if (backfillPermissions && admin.role !== 'root' && (!admin.permissions || admin.permissions.length === 0)) {
      const defaults = {
        support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
        sales: ['dashboard', 'leads', 'restaurants'],
      };
      admin.permissions = defaults[admin.role] || ['dashboard'];
      await admin.save();
    }

    // Fire-and-forget audit log
    AuditLog.create({
      adminId: admin._id,
      adminName: admin.displayName || admin.username,
      role: admin.role,
      action: 'admin.login',
      category: 'auth',
      ip: req.ip || '',
      userAgent: req.headers['user-agent'] || '',
      timestamp: new Date(),
    }).catch(() => {});

    const permissions = admin.role === 'root'
      ? ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management', 'onboarding', 'support_chat']
      : (admin.permissions || []);
    const token = signToken(
      {
        id: admin._id.toString(),
        email: admin.email || admin.username,
        // Carried so audit trails can name the human rather than their inbox.
        // adminAudit.middleware.js has read req.user.displayName since it was
        // written, but the claim was never signed into the token — so every
        // platform audit row has silently shown an email address instead.
        displayName: admin.displayName || admin.username,
        role: admin.role,
        permissions,
      },
      '8h'
    );

    setAuthCookie(res, cookieName, token, 8 * 60 * 60 * 1000);
    return res.json({
      user: {
        id: admin._id,
        username: admin.username,
        email: admin.email,
        displayName: admin.displayName,
        role: admin.role,
        // The dashboard stores this object as the user; its sidebar and route
        // guard read `permissions` from it. Same value the token carries.
        permissions,
      },
      mustChangePassword: admin.mustChangePassword === true,
    });
  } catch (err) {
    next(err);
  }
}

/** Platform admin dashboard. Website-only accounts sign in at the CMS app instead. */
export function superadminLogin(req, res, next) {
  return adminLogin(req, res, next, {
    gate: (admin) => (isCmsOnlyAdmin(admin)
      ? 'This account is for the website CMS. Sign in at cms.restrobomb.com.'
      : null),
    backfillPermissions: true,
  });
}

/** The website CMS app. Admits root and any admin holding a website permission. */
export function cmsLogin(req, res, next) {
  return adminLogin(req, res, next, {
    gate: (admin) => (canUseCms(admin)
      ? null
      : 'This account does not have access to the website CMS.'),
    backfillPermissions: false,
    cookieName: CMS_AUTH_COOKIE,
  });
}

export async function changeAdminPassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword required' });
    }
    if (String(newPassword).length < 12) {
      return res.status(400).json({ error: 'Password must be at least 12 characters' });
    }

    const admin = await Admin.findById(req.user.id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    const match = await comparePassword(currentPassword, admin.passwordHash);
    if (!match) return res.status(401).json({ error: 'Current password incorrect' });

    admin.passwordHash = await hashPassword(newPassword);
    admin.mustChangePassword = false;
    await admin.save();

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

const FORGOT_PASSWORD_MESSAGE = "If an account exists for this email, we've sent a reset code.";
const OTP_EXPIRY_MS = 10 * 60 * 1000;

export async function requestPasswordReset(req, res, next) {
  try {
    const email = req.body.email?.trim?.();
    if (!email) {
      return res.status(400).json({ error: 'Email required' });
    }
    // Case-insensitive, to match how login resolves an owner. Exact equality
    // here meant an owner stored as "Foo@x.com" could sign in but never reset.
    const emailRe = ownerEmailRegexExact(email);
    const restaurant = await Restaurant.findOne({ 'owner.email': emailRe }).lean();
    // Team members were never looked up at all, so "Forgot password?" silently
    // did nothing for everyone but the owner.
    const staff = restaurant
      ? []
      : await Staff.find({ email: email.toLowerCase(), isActive: { $ne: false } }).select('_id');
    if (!restaurant && !staff.length) {
      return res.status(200).json({ message: FORGOT_PASSWORD_MESSAGE });
    }
    if (!isEmailConfigured()) {
      return res.status(503).json({ error: 'Email is not configured. Please contact support.' });
    }
    const otp = generateOtp(6);
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS);
    const otpHashed = hashOtp(otp);
    if (restaurant) {
      await Restaurant.findOneAndUpdate(
        { 'owner.email': emailRe },
        {
          $set: {
            'owner.otpCode': otpHashed,
            'owner.otpExpiresAt': expiresAt,
          },
          $unset: { 'owner.otpAttempts': 1, 'owner.otpLockedUntil': 1 },
        }
      );
    } else {
      // One address can hold an account at several branches of a chain. The OTP
      // proves control of that inbox, so it unlocks all of them together —
      // anything narrower would need a branch to pick before the code is sent,
      // which would disclose where the address holds accounts.
      await Staff.updateMany(
        { _id: { $in: staff.map((s) => s._id) } },
        {
          $set: { otpCode: otpHashed, otpExpiresAt: expiresAt },
          $unset: { otpAttempts: 1, otpLockedUntil: 1 },
        }
      );
    }
    await sendPasswordResetOtp({ to: email, otp });
    return res.status(200).json({ message: FORGOT_PASSWORD_MESSAGE });
  } catch (err) {
    next(err);
  }
}

export async function resetPasswordWithOtp(req, res, next) {
  try {
    const email = req.body.email?.trim?.();
    const otp = req.body.otp?.trim?.();
    const newPassword = req.body.newPassword;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ error: 'Email, otp and newPassword required' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    // Case-insensitive, to match login and requestPasswordReset.
    const emailRe = ownerEmailRegexExact(email);
    const restaurant = await Restaurant.findOne({ 'owner.email': emailRe });
    const staff = restaurant
      ? []
      : await Staff.find({ email: email.toLowerCase(), isActive: { $ne: false } });
    if (!restaurant && !staff.length) {
      return res.status(400).json({ error: 'Invalid or expired reset code.' });
    }
    const now = new Date();
    // The owner keeps their OTP under `owner.*`; a team member holds the same
    // four fields at the top level. One shape covers both from here down.
    const holder = restaurant ? restaurant.owner : staff[0];
    const lockedUntil = holder?.otpLockedUntil;
    if (lockedUntil && now < new Date(lockedUntil)) {
      return res.status(429).json({
        error: 'Too many attempts. Try again in 15 minutes.',
      });
    }
    const storedOtp = holder?.otpCode;
    const expiresAt = holder?.otpExpiresAt;
    const inputHash = hashOtp(otp);
    if (!storedOtp || !expiresAt || now > new Date(expiresAt) || inputHash !== storedOtp) {
      const attempts = (holder?.otpAttempts || 0) + 1;
      const lockOut = attempts >= 5;
      if (restaurant) {
        await Restaurant.findOneAndUpdate(
          { 'owner.email': emailRe },
          lockOut
            ? {
                $set: {
                  'owner.otpAttempts': 0,
                  'owner.otpLockedUntil': new Date(Date.now() + 15 * 60 * 1000),
                },
                $unset: { 'owner.otpCode': 1, 'owner.otpExpiresAt': 1 },
              }
            : { $set: { 'owner.otpAttempts': attempts } }
        );
      } else {
        await Staff.updateMany(
          { _id: { $in: staff.map((s) => s._id) } },
          lockOut
            ? {
                $set: { otpAttempts: 0, otpLockedUntil: new Date(Date.now() + 15 * 60 * 1000) },
                $unset: { otpCode: 1, otpExpiresAt: 1 },
              }
            : { $set: { otpAttempts: attempts } }
        );
      }
      return res.status(401).json({ error: 'Invalid or expired reset code.' });
    }
    const passwordHash = await hashPassword(newPassword);
    if (restaurant) {
      await Restaurant.findOneAndUpdate(
        { 'owner.email': emailRe },
        {
          $set: { 'owner.passwordHash': passwordHash },
          $unset: {
            'owner.otpCode': 1,
            'owner.otpExpiresAt': 1,
            'owner.otpAttempts': 1,
            'owner.otpLockedUntil': 1,
          },
        }
      );
    } else {
      const ids = staff.map((s) => s._id);
      await Staff.updateMany(
        { _id: { $in: ids } },
        {
          $set: { passwordHash },
          $unset: { otpCode: 1, otpExpiresAt: 1, otpAttempts: 1, otpLockedUntil: 1 },
        }
      );
      // The password is in the token's blast radius the moment it changes —
      // every live session on these accounts has to go, same as an owner-driven
      // reset from the Team page.
      await Session.updateMany(
        { userId: { $in: ids }, userModel: 'Staff', isRevoked: false },
        { $set: { isRevoked: true, revokedAt: new Date() } }
      );
    }
    return res.status(200).json({ message: 'Password reset successfully. You can now log in.' });
  } catch (err) {
    next(err);
  }
}

export async function getMe(req, res) {
  res.json({ user: req.user });
}

export async function getSocketToken(req, res) {
  const socketToken = signToken(
    { id: req.user.id, role: req.user.role, restaurantId: req.user.restaurantId },
    '15m'
  );
  res.json({ token: socketToken });
}

export async function kitchenLogin(req, res) {
  res.status(501).json({ error: 'Kitchen login in Phase 2' });
}

/**
 * POST /auth/owner/set-password — owner replaces an admin-generated password; may add an email.
 *
 * Without a current password this is only allowed while `owner.mustChangePassword`
 * is true (the admin-issued password the owner has not replaced yet). After that a
 * signed-in counter tablet or a stolen cookie must not be able to lock the real
 * owner out, so the current password is required — same rule as changeAdminPassword.
 */
export async function setOwnerPassword(req, res, next) {
  try {
    const { newPassword, email, currentPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    const owner = await Restaurant.findById(req.user.restaurantId)
      .select('owner.mustChangePassword owner.passwordHash')
      .lean();
    if (!owner) return res.status(404).json({ error: 'Restaurant not found' });
    if (owner.owner?.mustChangePassword !== true) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({ error: 'currentPassword required' });
      }
      const match = await comparePassword(currentPassword, owner.owner?.passwordHash || DUMMY_HASH);
      if (!match) return res.status(401).json({ error: 'Current password incorrect' });
    }
    const set = {
      'owner.passwordHash': await hashPassword(newPassword),
      'owner.mustChangePassword': false,
    };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (cleanEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return res.status(400).json({ error: 'Email looks wrong' });
      const taken = await Restaurant.exists({ 'owner.email': ownerEmailRegexExact(cleanEmail), _id: { $ne: req.user.restaurantId } });
      if (taken) return res.status(409).json({ error: 'Email already registered' });
      set['owner.email'] = cleanEmail;
    }
    // Conditional on what was checked above, so a concurrent change between the
    // read and this write cannot be skipped past (flag cleared, or hash replaced).
    const guard = owner.owner?.mustChangePassword === true
      ? { 'owner.mustChangePassword': true }
      : { 'owner.passwordHash': owner.owner?.passwordHash };
    const r = await Restaurant.updateOne({ _id: req.user.restaurantId, ...guard }, { $set: set });
    if (!r.matchedCount) return res.status(409).json({ error: 'Password was changed meanwhile. Please try again.' });
    res.json({ ok: true });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: 'Email already registered' });
    next(err);
  }
}
