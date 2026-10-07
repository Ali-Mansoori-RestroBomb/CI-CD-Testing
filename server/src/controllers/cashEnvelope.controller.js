import mongoose from 'mongoose';
import {
  EnvelopeError, getEnvelope, startEnvelope, createDeposit, voidDeposit,
} from '../services/cashEnvelope/envelope.service.js';
import { businessRange } from './supplierCredit.controller.js';
import { ServiceError } from '../services/supplierCredit/supplierCredit.service.js';

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden'); err.status = 403; throw err;
  }
  return restaurantId;
}
// businessRange() (reused from supplierCredit.controller.js) throws ServiceError
// on a bad from/to — without this branch that fell through to the global error
// handler and, in production, lost its message behind a generic 500.
const fail = (res, next, err) => (
  (err instanceof EnvelopeError || err instanceof ServiceError) ? res.status(err.status).json({ error: err.message }) : next(err)
);
const actor = (req) => ({
  userId: req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? new mongoose.Types.ObjectId(String(req.user.id)) : null,
  name: req.user?.name || req.user?.email || '',
  role: req.user?.role || '',
});

export async function getEnvelopeHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { from, to } = await businessRange(restaurantId, req.query.from, req.query.to);
    res.json(await getEnvelope(restaurantId, { from, to }));
  } catch (err) { fail(res, next, err); }
}

export async function startEnvelopeHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    res.json(await startEnvelope(restaurantId, { openingBalance: req.body?.openingBalance, startedAt: req.body?.startedAt }));
  } catch (err) { fail(res, next, err); }
}

export async function createDepositHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const doc = await createDeposit(restaurantId, {
      amount: req.body?.amount, depositedAt: req.body?.depositedAt, note: req.body?.note,
      receiptUrl: req.body?.receiptUrl, recordedBy: actor(req),
    });
    res.status(201).json(doc);
  } catch (err) { fail(res, next, err); }
}

export async function voidDepositHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const by = actor(req);
    res.json(await voidDeposit(restaurantId, req.params.id, { by: by.userId, byName: by.name, reason: req.body?.reason }));
  } catch (err) { fail(res, next, err); }
}
