const REQUIRED = {
  orders: ['order_id', 'placed_at', 'total'],
  menu: ['external_item_id', 'name'],
  customers: ['phone'],
  inventory: ['external_ref_id', 'timestamp'],
};

export function validateMapping(mapping, entityType) {
  const present = new Set(Object.values(mapping));
  const required = REQUIRED[entityType] || [];
  const missing = required.filter((r) => !present.has(r));
  return { ok: missing.length === 0, missing };
}

export function applyManualMapping(rows, mapping /* , entityType */) {
  return rows.map((r) => {
    const out = {};
    for (const [src, canonical] of Object.entries(mapping)) {
      const v = r[src];
      switch (canonical) {
        case 'order_id': out.externalOrderId = v; break;
        case 'external_item_id': out.externalItemId = v; break;
        case 'placed_at': out.placedAt = v ? new Date(v) : null; break;
        case 'total': out.total = parseFloat(v) || 0; break;
        case 'phone': out.phone = v; break;
        case 'name': out.name = v; break;
        case 'category': out.category = v; break;
        case 'price': out.price = parseFloat(v) || 0; break;
        case 'external_ref_id': out.externalRefId = v; break;
        case 'timestamp': out.timestamp = v ? new Date(v) : null; break;
        default: /* drop unmapped */ break;
      }
    }
    return out;
  });
}
