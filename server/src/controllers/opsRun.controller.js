import crypto from 'crypto';
import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { materialiseAll } from '../services/opsRun.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';
import { putPublicObject } from '../services/storage.service.js';

const ALLOWED_PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Today in IST, the business date the rest of the product uses. */
function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export async function getToday(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);

    // DEVIATION from the brief: the brief validated `?date=` with a shape-only
    // regex (`/^\d{4}-\d{2}-\d{2}$/`) and fell back to today's date on
    // anything that failed it — which silently ACCEPTS a shape-valid but
    // impossible date like '2026-02-30' (Date.UTC rolls it forward to March
    // 2nd rather than failing), materialising and storing a run under a date
    // that never happened. A caller that explicitly asks for an impossible
    // date is refused instead of quietly redirected to today; only an absent
    // date falls back. `isValidYmd` reuses the exact round-trip check
    // `appliesOn` already relies on for the same reason.
    const rawDate = req.query.date;
    let date;
    if (rawDate === undefined || rawDate === null || rawDate === '') {
      date = todayIST();
    } else if (isValidYmd(String(rawDate))) {
      date = String(rawDate);
    } else {
      return res.status(400).json({ error: 'Invalid date.' });
    }

    const runs = await materialiseAll(restaurantId, date);
    const names = new Map(
      (await OpsProcess.find({ restaurantId }).select('name').lean())
        .map((p) => [String(p._id), p.name]),
    );

    res.json({
      date,
      runs: runs.map((r) => ({
        id: String(r._id),
        processId: String(r.processId),
        processName: names.get(String(r.processId)) || 'Process',
        entries: r.entries.map((e) => ({
          taskId: String(e.taskId), label: e.label, phase: e.phase, proof: e.proof,
          assignee: e.assignee || null, status: e.status, auto: e.auto,
          doneByName: e.doneByName || '', doneAt: e.doneAt || null,
          note: e.note || '', photoUrl: e.photoUrl || '',
        })),
      })),
    });
  } catch (err) { next(err); }
}

export async function tickEntry(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    // restaurantId in the FILTER: another outlet's run must miss, not
    // match-then-fail.
    const run = await OpsRun.findOne({ _id: req.params.runId, restaurantId });
    if (!run) return res.status(404).json({ error: 'Run not found.' });

    const entry = run.entries.find((e) => String(e.taskId) === String(req.params.taskId));
    if (!entry) return res.status(404).json({ error: 'Task not found on this run.' });

    // An auto-satisfied task is never hand-tickable. If a human can tick it
    // anyway, the signal is decoration and the record stops meaning anything.
    const process = await OpsProcess.findOne({ _id: run.processId, restaurantId }).select('tasks').lean();
    const task = (process?.tasks || []).find((t) => String(t._id) === String(entry.taskId));
    if (task?.autoSource) {
      return res.status(400).json({ error: 'This task is completed by the system, not by hand.' });
    }

    const note = String(req.body?.note || '').trim();
    const photoUrl = String(req.body?.photoUrl || '').trim();
    if (entry.proof === 'note' && !note) return res.status(400).json({ error: 'This task needs a note.' });
    if (entry.proof === 'photo' && !photoUrl) return res.status(400).json({ error: 'This task needs a photo.' });

    entry.status = 'done';
    entry.doneBy = req.user?.id || null;
    entry.doneByName = req.user?.name || req.user?.email || '';
    entry.doneAt = new Date();
    entry.note = note;
    entry.photoUrl = photoUrl;
    entry.auto = false;
    await run.save();

    res.json({ ok: true, entry: { taskId: String(entry.taskId), status: entry.status, doneByName: entry.doneByName, doneAt: entry.doneAt } });
  } catch (err) { next(err); }
}

/** Same shape as expenses' uploadReceipt — multer memory storage upstream. */
export async function uploadOpsPhoto(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = ALLOWED_PHOTO_TYPES[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Unsupported file type' });
    const key = `ops-photos/${restaurantId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    let url;
    try {
      url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw e;
    }
    res.status(201).json({ url });
  } catch (err) { next(err); }
}
