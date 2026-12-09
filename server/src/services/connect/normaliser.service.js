import { applyManualMapping } from './manualMapping.service.js';

const MAPPER_BY_ENTITY = {
  orders: 'mapOrders',
  menu: 'mapMenu',
  customers: 'mapCustomers',
  inventory: 'mapInventory',
};

export function normalise({ detector, entityType, rows, restaurantId, importId, mapping = null }) {
  const mapperName = MAPPER_BY_ENTITY[entityType];
  if (!mapperName) throw new Error(`unknown_entity_type:${entityType}`);

  const baseRecords = mapping
    ? applyManualMapping(rows, mapping, entityType)
    : (detector[mapperName]?.(rows) ?? []);

  const now = new Date();
  return baseRecords.map((record) => ({
    ...record,
    restaurantId,
    dataOrigin: { kind: detector.meta.name, importId, importedAt: now },
  }));
}
