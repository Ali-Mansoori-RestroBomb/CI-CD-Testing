// Pure transforms between brain results, review rows and import rows (spec #56 §6.4, §7.2).

export const normKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const rowKey = (category, name) => `${normKey(category)}\u0000${normKey(name)}`;

export function buildReviewRows(files, { skipFileIndexes = [], existingRows = [] } = {}) {
  const skip = new Set(skipFileIndexes);
  const taken = new Set(existingRows.map((r) => rowKey(r.category, r.name)));
  const categorySpelling = new Map(existingRows.map((r) => [normKey(r.category), r.category]));
  const byKey = new Map();

  files.forEach((file, fileIndex) => {
    if (skip.has(fileIndex) || file?.status !== 'done' || !file.result) return;
    for (const it of file.result.items || []) {
      const catNorm = normKey(it.category_name);
      if (!categorySpelling.has(catNorm)) categorySpelling.set(catNorm, it.category_name);
      const key = rowKey(it.category_name, it.name);
      if (taken.has(key)) continue;
      const row = {
        rowId: `${fileIndex}:${it.ref}`,
        fileIndex,
        sourcePage: it.source_page ?? null,
        include: it.price != null,
        category: categorySpelling.get(catNorm),
        name: it.name,
        description: it.description ?? null,
        price: it.price ?? null,
        priceText: it.price_text ?? null,
        variants: it.variants || [],
        isVeg: typeof it.is_veg === 'boolean' ? it.is_veg : null,
        confidence: it.confidence ?? 0,
        warnings: it.warnings || [],
      };
      const prev = byKey.get(key);
      if (!prev || row.confidence > prev.confidence) byKey.set(key, row);
    }
  });
  return [...byKey.values()];
}

// A plain-priced photo row never changes an existing item's size prices
// (menuImport.service buildPhotoMergeUpdate) — this warning tells the reviewer so.
export const EXISTING_VARIANTS_KEPT = 'existing_variants_kept';

/** Import payloads carry priceVariants only for 2+ variants; fewer is a plain price. */
export const hasPayloadVariants = (row) => Array.isArray(row.variants) && row.variants.length >= 2;

export function annotateMatches(rows, catalog) {
  const categories = new Map(catalog.map((c) => [normKey(c.category), c.category]));
  const items = new Map(catalog.map((c) => [rowKey(c.category, c.name), c]));
  return rows.map((row) => {
    const hit = items.get(rowKey(row.category, row.name));
    const keepsVariants = Boolean(hit?.priceVariants?.length) && !hasPayloadVariants(row);
    const warnings = (row.warnings || []).filter((w) => w !== EXISTING_VARIANTS_KEPT);
    if (keepsVariants) warnings.push(EXISTING_VARIANTS_KEPT);
    return {
      ...row,
      category: categories.get(normKey(row.category)) ?? row.category,
      warnings,
      match: hit ? 'update' : 'new',
      matchId: hit ? hit._id : null,
      currentPrice: hit ? hit.price : null,
    };
  });
}

export function rowToImportRow(row) {
  const variants = Array.isArray(row.variants) ? row.variants : [];
  // A variant row's price IS its first variant — the payload does the same, so the
  // plain price box (hidden in the UI for these rows) can never disagree with it.
  const price = variants.length ? variants[0]?.price : row.price;
  const out = {
    name: String(row.name ?? '').trim(),
    category: String(row.category ?? '').trim(),
    price: price == null ? '' : String(price),
    description: row.description ? String(row.description) : '',
    isveg: row.isVeg === false ? 'no' : 'yes',
  };
  if (variants.length >= 2) out.priceVariants = variants.map(({ key, label, price: p }) => ({ key, label, price: p }));
  return out;
}

// Keep commitBlockers IDENTICAL to client selectCommitBlockers (reviewReducer.js).
const isPositive = (p) => p != null && p !== '' && Number(p) > 0;
const isPricedVariant = (v) => v != null && typeof v === 'object' && isPositive(v.price)
  && typeof v.key === 'string' && v.key !== '' && typeof v.label === 'string' && v.label !== '';
export const isPricedRow = (r) => isPositive(r.price)
  || (Array.isArray(r.variants) && r.variants.length > 0 && r.variants.every(isPricedVariant));

export function commitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  const seen = new Set();
  let duplicate = 0;
  for (const r of included) {
    const key = rowKey(r.category, r.name);
    if (seen.has(key)) duplicate++;
    else seen.add(key);
  }
  return {
    noPrice: included.filter((r) => !isPricedRow(r)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
    duplicate,
  };
}
