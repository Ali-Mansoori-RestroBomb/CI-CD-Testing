import ConnectImport from '../../models/ConnectImport.js';
import Restaurant from '../../models/Restaurant.js';
import { parseFile } from './parser.service.js';
import { detect } from './detector.service.js';
import { detectors } from './detectors/index.js';
import { normalise } from './normaliser.service.js';
import { ingestOrders, ingestMenu, ingestCustomers, ingestInventory, rollbackImport } from './ingest.service.js';
import { progressBus } from './progressBus.js';
import { auditWrite } from '../audit.service.js';
import { callSlingAggregate } from './slingClient.js';

const ENTITY_ORDER = ['menu', 'customers', 'orders', 'inventory'];

/** Synthetic detector used when the owner supplies a manual column mapping. */
const MANUAL_DETECTOR = { meta: { name: 'other', version: '1.0.0' } };

/** Map entityType → ConnectImport.counts field name */
const COUNT_FIELD = {
  orders: 'ordersIngested',
  menu: 'menuItemsIngested',
  customers: 'customersIngested',
  inventory: 'inventoryMovementsIngested',
};

function emit(importId, event, data) {
  progressBus.emit(String(importId), { event, data });
}

export async function runImport({ importId }) {
  const ci = await ConnectImport.findById(importId);
  if (!ci) throw new Error('import_not_found');
  ci.status = 'parsing';
  await ci.save();
  emit(importId, 'progress', { phase: 'parsing' });

  try {
    const parsedFiles = [];
    for (const file of ci.files) {
      const parsed = await parseFile({ filepath: file.localPath, mime: file.mime, maxRows: 500_000 });
      parsedFiles.push({ ...file.toObject(), ...parsed });
    }

    const primary = parsedFiles.find((f) => f.entityType === 'orders') || parsedFiles[0];
    const detection = await detect({ headers: primary.headers, rows: primary.rows.slice(0, 50) });

    /** Park the import at manual-mapping status and emit the column-mapping preview. */
    async function parkAtMapping() {
      const preview = {
        files: parsedFiles.map((f) => ({
          name: f.name,
          entityType: f.entityType,
          rowCount: f.rows.length,
          columnMapping: (f.headers || []).map((h) => ({ source: h, canonical: null })),
          samplePreview: f.rows.slice(0, 5),
        })),
      };
      ci.status = 'mapping';
      ci.preview = preview;
      await ci.save();
      emit(importId, 'progress', { phase: 'mapping_required', preview });
    }

    if (!detection.detector && !ci.mapping) {
      // Low-confidence or no-match detection with no prior manual mapping →
      // build a preview so the client can render the column-mapping UI.
      await parkAtMapping();
      return;
    }

    // Zero-rows guard (AUTO path only, not when ci.mapping is set):
    // A skeleton detector may match on marker headers but its mapOrders() returns [].
    // Ingesting would silently complete with 0 rows — misleading green check.
    // Instead, treat this like low-confidence and park at manual mapping.
    if (detection.detector && !ci.mapping && primary.rows.length > 0) {
      const probeOrders = detection.detector.mapOrders(primary.rows);
      if (probeOrders.length === 0) {
        await parkAtMapping();
        return;
      }
    }

    // On the manual path ci.mapping is truthy — use the synthetic detector so
    // normalise() receives a valid detector.meta.name ('other') and can tag dataOrigin.
    const usedDetector = detection.detector ?? (ci.mapping ? MANUAL_DETECTOR : detectors.find((d) => d.meta.name === ci.posSource));

    ci.posSource = usedDetector.meta.name;
    ci.detectorVersion = `${usedDetector.meta.name}-${usedDetector.meta.version}`;
    ci.status = 'ingesting';
    await ci.save();

    for (const entityType of ENTITY_ORDER) {
      if (ci.cancelRequested) {
        await rollbackImport(importId);
        ci.status = 'cancelled';
        await ci.save();
        emit(importId, 'cancelled', {});
        return;
      }
      const file = parsedFiles.find((f) => f.entityType === entityType);
      if (!file) continue;
      const records = normalise({
        detector: usedDetector,
        entityType,
        rows: file.rows,
        restaurantId: ci.restaurantId,
        importId,
        mapping: ci.mapping?.[entityType],
      });
      const writer = { orders: ingestOrders, menu: ingestMenu, customers: ingestCustomers, inventory: ingestInventory }[entityType];
      const { written } = await writer(records, { onProgress: (p) => emit(importId, 'progress', { phase: 'ingesting', ...p }) });
      const fieldName = COUNT_FIELD[entityType] || `${entityType}Ingested`;
      ci.counts[fieldName] = (ci.counts[fieldName] || 0) + written;
    }
    ci.markModified('counts');
    await ci.save();

    ci.status = 'aggregating';
    await ci.save();
    emit(importId, 'progress', { phase: 'aggregating' });
    const agg = await callSlingAggregate(importId);

    ci.status = agg ? 'completed' : 'completed_partial';
    ci.completedAt = new Date();
    await ci.save();

    await Restaurant.updateOne(
      { _id: ci.restaurantId },
      {
        $set: { 'connect.lastImportAt': new Date() },
        $inc: { 'connect.totalRowsImported': (ci.counts.ordersIngested || 0) + (ci.counts.menuItemsIngested || 0) },
      }
    );

    await auditWrite({
      restaurantId: ci.restaurantId,
      action: 'import.completed',
      actorType: 'system',
      targetCount: ci.counts.ordersIngested,
      metadata: { importId: String(importId), posSource: ci.posSource },
    });
    emit(importId, 'completed', { importId: String(importId), totalRows: ci.counts.ordersIngested, redirectTo: '/connect/first-pulse' });
  } catch (err) {
    ci.status = 'failed';
    ci.errors = [{ file: 'runner', row: -1, reason: err.message }];
    await ci.save();
    emit(importId, 'failed', { error: err.message });
    await auditWrite({
      restaurantId: ci.restaurantId,
      action: 'import.failed',
      actorType: 'system',
      metadata: { importId: String(importId), reason: err.message },
    });
  }
}
