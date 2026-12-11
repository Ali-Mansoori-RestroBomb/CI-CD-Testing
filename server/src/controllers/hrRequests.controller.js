import Staff from '../models/Staff.js';
import { REQUEST_STATUSES } from '../models/LeaveRequest.js';
import * as leave from '../services/leaveRequest.service.js';
import * as advance from '../services/advanceRequest.service.js';

/**
 * Dashboard side of staff-app leave/advance requests (owner or manager). The
 * decisions go through the SAME service functions as the app's team routes, so
 * the claim, the register write and the self-decide rule are shared.
 */

const sendErr = (res, next) => (err) => (err.status && err.body ? res.status(err.status).json(err.body) : next(err));

/** The deciding user. An owner's token id is the restaurant's, so it can never equal a requester's staff id. */
async function actorOf(req) {
  let name = req.user.name || '';
  if (!name && req.user.role !== 'owner') name = (await Staff.findById(req.user.id).select('name').lean())?.name || '';
  return { id: req.user.id, name, role: req.user.role };
}

const statusOf = (req) => String(req.query.status || 'pending');
const badStatus = (s) => s !== 'all' && !REQUEST_STATUSES.includes(s);

export async function listLeave(req, res, next) {
  try {
    const status = statusOf(req);
    if (badStatus(status)) return res.status(400).json({ error: 'Unknown status' });
    res.json(await leave.listForTeam(req.params.restaurantId, status));
  } catch (err) { next(err); }
}

export async function listAdvance(req, res, next) {
  try {
    const status = statusOf(req);
    if (badStatus(status)) return res.status(400).json({ error: 'Unknown status' });
    res.json(await advance.listForTeam(req.params.restaurantId, status));
  } catch (err) { next(err); }
}

export async function approveLeave(req, res, next) {
  try {
    res.json(await leave.approveLeave(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, leavePaid: req.body?.leavePaid,
    }));
  } catch (err) { sendErr(res, next)(err); }
}

export async function rejectLeave(req, res, next) {
  try {
    res.json(await leave.rejectLeave(req.params.id, await actorOf(req), { restaurantId: req.params.restaurantId, note: req.body?.note }));
  } catch (err) { sendErr(res, next)(err); }
}

export async function approveAdvance(req, res, next) {
  try {
    res.json(await advance.approveAdvance(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, paymentMode: req.body?.paymentMode,
    }));
  } catch (err) { sendErr(res, next)(err); }
}

export async function rejectAdvance(req, res, next) {
  try {
    res.json(await advance.rejectAdvance(req.params.id, await actorOf(req), { restaurantId: req.params.restaurantId, note: req.body?.note }));
  } catch (err) { sendErr(res, next)(err); }
}
