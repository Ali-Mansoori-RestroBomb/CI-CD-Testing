import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import ConnectImport from '../models/ConnectImport.js';
import ConnectAuditLog from '../models/ConnectAuditLog.js';
import GrievanceTicket from '../models/GrievanceTicket.js';
import { runImport } from '../services/connect/runner.service.js';
import { progressBus } from '../services/connect/progressBus.js';
import { validateMapping } from '../services/connect/manualMapping.service.js';
import { rollbackImport } from '../services/connect/ingest.service.js';
import { buildFirstPulse } from '../services/connect/firstPulse.service.js';
import { auditWrite } from '../services/audit.service.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_TOTAL_IMPORT_BYTES = 100 * 1024 * 1024; // 100 MB total per session
// Root of the monorepo: server/src/controllers → ../../.. → repo root
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

export async function postConsent(req, res) {
  const { type, version, acceptedFromUrl } = req.body;
  if (!['dpa', 'minor_attestation'].includes(type)) {
    return res.status(400).json({ error: 'bad type', code: 'BAD_TYPE' });
  }
  const update = type === 'dpa'
    ? { 'connect.dpa': { acceptedAt: new Date(), version, acceptedByUserId: req.user.id, ipAddress: req.ip } }
    : { 'connect.minorAttestation': { acceptedAt: new Date(), version, acceptedByUserId: req.user.id } };
  await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: update });
  const next = type === 'dpa' ? '/connect/minor-attestation' : '/connect/import';
  res.json({ ok: true, next });
}

export async function postImport(req, res) {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'no files attached', code: 'NO_FILES' });
  }
  const totalBytes = (req.files || []).reduce((sum, f) => sum + f.size, 0);
  if (totalBytes > MAX_TOTAL_IMPORT_BYTES) {
    // best-effort cleanup before rejecting
    for (const f of req.files) fs.unlink(f.path, () => {});
    return res.status(413).json({ error: 'Combined file size exceeds 100 MB limit', code: 'IMPORT_FILE_TOO_LARGE' });
  }
  const r = await Restaurant.findById(req.user.restaurantId);
  if (!r?.connect?.dpa?.acceptedAt) return res.status(412).json({ error: 'DPA not accepted', code: 'DPA_NOT_ACCEPTED' });
  if (!r?.connect?.minorAttestation?.acceptedAt) return res.status(412).json({ error: 'Minor attestation required', code: 'MINOR_ATTESTATION_REQUIRED' });

  const files = await Promise.all((req.files || []).map(async (f) => ({
    name: f.originalname,
    size: f.size,
    mime: f.mimetype,
    localPath: f.path,
    sha256: await sha256OfFile(f.path),
    entityType: inferEntityType(f.originalname),
  })));

  const existing = await ConnectImport.findOne({
    restaurantId: req.user.restaurantId,
    status: 'completed',
    'files.sha256': { $in: files.map((f) => f.sha256) },
  }).sort('-uploadedAt');
  if (existing) {
    return res.json({ importId: existing._id, code: 'IMPORT_DUPLICATE_FILE', alreadyImportedAt: existing.completedAt });
  }

  const ci = await ConnectImport.create({
    restaurantId: req.user.restaurantId,
    uploadedByUserId: req.user.id,
    files,
    status: 'uploading',
  });
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ importId: ci._id, status: 'parsing' });
}

function sha256OfFile(p) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const s = createReadStream(p);
    s.on('error', reject);
    s.on('data', (chunk) => hash.update(chunk));
    s.on('end', () => resolve(hash.digest('hex')));
  });
}

function inferEntityType(name) {
  const n = name.toLowerCase();
  if (n.includes('order')) return 'orders';
  if (n.includes('menu') || n.includes('item')) return 'menu';
  if (n.includes('customer') || n.includes('client')) return 'customers';
  if (n.includes('inventor') || n.includes('stock')) return 'inventory';
  return 'orders';
}

export async function postAgentImport(req, res) {
  const r = req.restaurant; // set by requireConnectAgent
  if (!r?.connect?.dpa?.acceptedAt) return res.status(412).json({ error: 'DPA not accepted', code: 'DPA_NOT_ACCEPTED' });
  if (!r?.connect?.minorAttestation?.acceptedAt) return res.status(412).json({ error: 'Minor attestation required', code: 'MINOR_ATTESTATION_REQUIRED' });

  if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No files', code: 'NO_FILES' });
  const totalBytes = (req.files || []).reduce((sum, f) => sum + f.size, 0);
  if (totalBytes > MAX_TOTAL_IMPORT_BYTES) {
    for (const f of req.files) fs.unlink(f.path, () => {});
    return res.status(413).json({ error: 'Combined file size exceeds 100 MB limit', code: 'IMPORT_FILE_TOO_LARGE' });
  }

  const files = await Promise.all((req.files || []).map(async (f) => ({
    name: f.originalname,
    size: f.size,
    mime: f.mimetype,
    localPath: f.path,
    sha256: await sha256OfFile(f.path),
    entityType: inferEntityType(f.originalname),
  })));

  const existing = await ConnectImport.findOne({
    restaurantId: r._id, status: 'completed', 'files.sha256': { $in: files.map((f) => f.sha256) },
  }).sort('-uploadedAt');
  if (existing) return res.json({ importId: existing._id, code: 'IMPORT_DUPLICATE_FILE', alreadyImportedAt: existing.completedAt });

  const ci = await ConnectImport.create({
    restaurantId: r._id,
    uploadedByUserId: null,
    files,
    status: 'uploading',
  });
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ importId: ci._id, status: 'parsing' });
}

export async function getAgentImport(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  }
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.restaurant._id)) {
    return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  }
  res.json({
    importId: ci._id, status: ci.status, posSource: ci.posSource,
    counts: ci.counts, errors: (ci.errors || []).slice(0, 100),
    uploadedAt: ci.uploadedAt, completedAt: ci.completedAt,
  });
}

export async function getImport(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  }
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) {
    return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  }
  res.json({
    importId: ci._id,
    status: ci.status,
    posSource: ci.posSource,
    counts: ci.counts,
    errors: (ci.errors || []).slice(0, 100),
    uploadedAt: ci.uploadedAt,
    completedAt: ci.completedAt,
  });
}
export async function streamImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  const send = ({ event, data }) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  const handler = (m) => send(m);
  progressBus.on(String(req.params.id), handler);
  send({ event: 'progress', data: { phase: ci.status, counts: ci.counts } });
  req.on('close', () => progressBus.off(String(req.params.id), handler));
}
export async function postMapping(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (ci.status !== 'mapping') return res.status(409).json({ error: 'wrong status', code: 'WRONG_STATUS' });
  for (const [entityType, m] of Object.entries(req.body.mapping || {})) {
    const v = validateMapping(m, entityType);
    if (!v.ok) return res.status(422).json({ error: 'mapping incomplete', code: 'IMPORT_MAPPING_INCOMPLETE', missing: v.missing, entityType });
  }
  ci.mapping = req.body.mapping;
  await ci.save();
  res.json({ ok: true });
}

export async function postConfirm(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (ci.status !== 'mapping') return res.status(409).json({ error: 'wrong status', code: 'WRONG_STATUS' });
  ci.status = 'ingesting';
  await ci.save();
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ ok: true });
}
export async function deleteImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (['completed', 'failed', 'cancelled'].includes(ci.status)) {
    return res.status(409).json({ error: 'cannot cancel terminal state', code: 'WRONG_STATUS' });
  }
  ci.cancelRequested = true;
  await ci.save();
  if (['uploading', 'parsing', 'mapping'].includes(ci.status)) {
    await rollbackImport(ci._id);
    ci.status = 'cancelled';
    await ci.save();
  }
  res.json({ ok: true, status: ci.status });
}
export async function getFirstPulse(req, res) {
  const [pulse] = await Promise.all([
    buildFirstPulse(req.user.restaurantId),
    // Best-effort activation event — fires ONCE per restaurant on first First-Pulse.
    // Runs concurrently with the pulse build and is wrapped in try/catch so any
    // failure here is silent and never delays or breaks the response.
    (async () => {
      try {
        const restaurantId = req.user.restaurantId;
        // Guard: only emit if we haven't already recorded activation for this restaurant.
        const alreadyActivated = await ConnectAuditLog.findOne(
          { restaurantId, action: 'connect.activation' },
          { _id: 1 },
        ).lean();
        if (!alreadyActivated) {
          // Find the earliest import.completed (or import.start as fallback) to anchor
          // the time-to-activate measurement.
          const firstImport = await ConnectAuditLog.findOne(
            { restaurantId, action: { $in: ['import.completed', 'import.start'] } },
            { timestamp: 1, action: 1 },
          ).sort({ timestamp: 1 }).lean();

          if (firstImport) {
            const now = Date.now();
            const timeToActivateMs = now - new Date(firstImport.timestamp).getTime();
            await auditWrite({
              restaurantId,
              action: 'connect.activation',
              actorType: 'user',
              actorId: req.user.id,
              metadata: {
                timeToActivateMs,
                // Store as ISO string — redact() converts Date objects to {} (empty
                // BSON doc) since Date has no enumerable own properties.
                firstImportAt: new Date(firstImport.timestamp).toISOString(),
                firstImportAction: firstImport.action,
              },
            });
          }
        }
      } catch (err) {
        // Activation audit failure must never bubble — pulse response is unaffected.
        console.error('connect.activation.audit.failed', err?.message);
      }
    })(),
  ]);
  res.json(pulse);
}

export async function getDpa(req, res) {
  const version = req.query.version || 'v0.1';
  const safeVersion = String(version).replace(/[^a-z0-9.\-]/gi, '');
  try {
    const md = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'legal', `dpa-${safeVersion}.md`), 'utf8');
    res.setHeader('X-DPA-Version', safeVersion);
    res.type('text/markdown').send(md);
  } catch {
    res.status(404).json({ error: 'unknown version', code: 'DPA_VERSION_UNKNOWN' });
  }
}

export async function postGrievance(req, res) {
  const { subject, body, classification } = req.body;
  if (!subject || !body) return res.status(400).json({ error: 'subject and body required', code: 'BAD_REQUEST' });
  const t = await GrievanceTicket.create({
    restaurantId: req.user.restaurantId,
    openedByUserId: req.user.id,
    subject, body,
    dpdpClassification: classification || 'general',
  });
  res.json({ ticketId: t._id });
}

export async function postTelemetry(req, res) {
  const events = req.body?.events;
  if (!Array.isArray(events) || events.length > 100) return res.status(400).end();
  for (const e of events) {
    await ConnectAuditLog.create({
      timestamp: new Date(e.timestamp || Date.now()),
      restaurantId: req.user?.restaurantId ?? null,
      actorType: 'system',
      action: `extension.${e.name}`,
      metadata: { ...e.props, _source: 'extension' },
    }).catch(() => {});
  }
  res.json({ accepted: events.length });
}

export async function getSyncStatus(req, res) {
  const recent = await ConnectAuditLog.find({ restaurantId: req.user.restaurantId, action: 'import.completed' })
    .sort('-timestamp')
    .limit(5);
  res.json({ recent: recent.map((r) => ({ at: r.timestamp, count: r.targetCount, posSource: r.metadata?.posSource })) });
}
