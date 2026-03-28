/**
 * Smart CSV/Excel column mapper for menu import.
 * 3 layers: Known POS detection → Fuzzy header matching → Content inference.
 */

const POS_FORMATS = [
  {
    name: 'PetPooja',
    detect: (headers) => headers.some((h) => h === 'itemname') && headers.some((h) => h === 'itemprice'),
    mapping: { name: 'itemname', price: 'itemprice', category: 'itemcategory', veg: 'foodtype' },
  },
  {
    name: 'POSist',
    detect: (headers) => headers.some((h) => h === 'item name') && headers.some((h) => h === 'selling price'),
    mapping: { name: 'item name', price: 'selling price', category: 'menu group', veg: 'veg/non veg' },
  },
  {
    name: 'Torqus',
    detect: (headers) => headers.some((h) => h === 'productname') && headers.some((h) => h === 'mrp'),
    mapping: { name: 'productname', price: 'mrp', category: 'category', veg: null },
  },
];

const FIELD_PATTERNS = {
  name: ['item name', 'dish name', 'name', 'item', 'dish', 'product', 'menu item', 'product name', 'dish name'],
  price: ['price', 'rate', 'mrp', 'cost', 'amount', 'selling price', 'sp', 'sell price'],
  category: ['category', 'type', 'group', 'section', 'course', 'menu group', 'menu category', 'food category'],
  veg: ['veg', 'is_veg', 'food type', 'veg/non-veg', 'diet', 'foodtype', 'veg nonveg', 'food_type'],
};

function normalize(s) {
  return (s || '')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[_\-.]/g, ' ')
    .replace(/\s+/g, ' ');
}

export function detectPosFormat(rawHeaders) {
  const normalized = rawHeaders.map(normalize);
  for (const format of POS_FORMATS) {
    if (format.detect(normalized)) {
      const mapping = {};
      for (const [field, pattern] of Object.entries(format.mapping)) {
        if (!pattern) continue;
        const idx = normalized.indexOf(normalize(pattern));
        if (idx !== -1) mapping[field] = rawHeaders[idx];
      }
      return { name: format.name, mapping };
    }
  }
  return null;
}

export function fuzzyMatchHeaders(rawHeaders) {
  const mapping = {};
  const used = new Set();

  for (const [field, patterns] of Object.entries(FIELD_PATTERNS)) {
    for (const header of rawHeaders) {
      if (used.has(header)) continue;
      const norm = normalize(header);
      const match = patterns.some((p) => norm === p || norm.includes(p) || p.includes(norm));
      if (match) {
        mapping[field] = header;
        used.add(header);
        break;
      }
    }
  }

  return mapping;
}

export function inferFromContent(rawHeaders, rows) {
  if (rows.length === 0) return {};
  const mapping = {};
  const colCount = rawHeaders.length;

  const colStats = [];
  for (let c = 0; c < colCount; c++) {
    const values = rows.map((r) => (r[c] || '').toString().trim()).filter(Boolean);
    const numericCount = values.filter((v) => !Number.isNaN(parseFloat(v.replace(/[₹,]/g, '')))).length;
    const uniqueValues = new Set(values.map((v) => v.toLowerCase()));
    const avgLen = values.reduce((s, v) => s + v.length, 0) / (values.length || 1);
    const isVegLike = values.every((v) =>
      /^(veg|non[- ]?veg|v|nv|yes|no|true|false|vegetarian|1|0)$/i.test(v)
    );

    colStats.push({
      col: c,
      numericCount,
      uniqueCount: uniqueValues.size,
      avgLen,
      isVegLike,
      total: values.length,
    });
  }

  const vegCol = colStats.find((s) => s.isVegLike && s.total > 0);
  if (vegCol) mapping.veg = rawHeaders[vegCol.col];

  const priceCol = colStats
    .filter((s) => !mapping.veg || rawHeaders[s.col] !== mapping.veg)
    .find((s) => s.total > 0 && s.numericCount / s.total > 0.7);
  if (priceCol) mapping.price = rawHeaders[priceCol.col];

  const categoryCol = colStats
    .filter((s) => !Object.values(mapping).includes(rawHeaders[s.col]))
    .find((s) => s.uniqueCount > 1 && s.uniqueCount < 15 && s.numericCount / (s.total || 1) < 0.3);
  if (categoryCol) mapping.category = rawHeaders[categoryCol.col];

  const nameCol = colStats
    .filter((s) => !Object.values(mapping).includes(rawHeaders[s.col]))
    .find((s) => s.avgLen > 3 && s.avgLen < 60 && s.numericCount / (s.total || 1) < 0.3);
  if (nameCol) mapping.name = rawHeaders[nameCol.col];

  return mapping;
}

export function autoMapColumns(headers, sampleRows = []) {
  const pos = detectPosFormat(headers);
  if (pos && pos.mapping.name && pos.mapping.price) {
    return { posFormat: pos.name, mapping: pos.mapping, confidence: 'high' };
  }

  const fuzzy = fuzzyMatchHeaders(headers);
  if (fuzzy.name && fuzzy.price) {
    return { posFormat: null, mapping: fuzzy, confidence: 'medium' };
  }

  const inferred = inferFromContent(headers, sampleRows);
  const merged = { ...inferred, ...fuzzy };
  const confidence = merged.name && merged.price ? 'low' : 'low';
  return { posFormat: null, mapping: merged, confidence };
}

export function normalizePrice(raw) {
  if (raw == null || raw === '') return null;
  const cleaned = raw.toString().replace(/[₹,\s]/g, '');
  const num = parseFloat(cleaned);
  return Number.isNaN(num) ? null : Math.round(num * 100) / 100;
}

export function normalizeVeg(raw) {
  if (raw == null || raw === '') return null;
  const val = raw.toString().trim().toLowerCase();
  if (['veg', 'v', 'yes', '1', 'true', 'vegetarian'].includes(val)) return true;
  if (['non-veg', 'non veg', 'nonveg', 'nv', 'no', '0', 'false', 'non-vegetarian'].includes(val)) return false;
  return null;
}

export function normalizeCategory(raw) {
  if (!raw || !raw.toString().trim()) return 'Uncategorized';
  return raw.toString().trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function rowsToCsvString(rows) {
  const header = 'name,category,price,isVeg';
  const lines = rows.map((r) => {
    const name = (r.name || '').replace(/,/g, ' ');
    const category = (r.category || 'Uncategorized').replace(/,/g, ' ');
    const price = r.price ?? 0;
    const isVeg = r.isVeg === true ? 'yes' : r.isVeg === false ? 'no' : '';
    return `${name},${category},${price},${isVeg}`;
  });
  return [header, ...lines].join('\n');
}
