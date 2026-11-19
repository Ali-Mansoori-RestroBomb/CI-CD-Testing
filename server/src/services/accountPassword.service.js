import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { comparePassword } from './auth.service.js';

/**
 * Check a password against the account of whoever is actually calling.
 *
 * Two kinds of account exist and they live in different places: the owner's hash
 * is on the restaurant document, every other role's is on their Staff row. Both
 * the inventory unlock and the cancel gate need exactly this answer, so it lives
 * here once — a second copy is how the two drift and one of them quietly stops
 * checking anything.
 *
 * Always awaits a bcrypt compare, even when no hash was found, so a missing
 * account cannot be told apart from a wrong password by how long the reply takes.
 *
 * @param {{ id: string, role: string, restaurantId: string }} user  req.user
 * @param {string} supplied  the password as typed
 * @param {object} [deps]    injectable for tests
 * @returns {Promise<boolean>}
 */
export async function verifyOwnAccountPassword(user, supplied, deps = {}) {
  const RestaurantModel = deps.Restaurant || Restaurant;
  const StaffModel = deps.Staff || Staff;
  const compare = deps.comparePassword || comparePassword;

  const password = String(supplied ?? '');
  if (!password) return false;

  let hash = null;
  if (user?.role === 'owner') {
    const restaurant = await RestaurantModel.findById(user.restaurantId).select('owner.passwordHash').lean();
    hash = restaurant?.owner?.passwordHash || null;
  } else if (user?.id) {
    const staff = await StaffModel.findById(user.id).select('passwordHash').lean();
    hash = staff?.passwordHash || null;
  }

  // A dummy hash rather than an early return: see the timing note above.
  const DUMMY = '$2a$10$0000000000000000000000000000000000000000000000000000';
  const ok = await compare(password, hash || DUMMY);
  return !!hash && ok;
}
