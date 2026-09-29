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

export function annotateMatches(rows, catalog) {
  const categories = new Map(catalog.map((c) => [normKey(c.category), c.category]));
  const items = new Map(catalog.map((c) => [rowKey(c.category, c.name), c]));
  return rows.map((row) => {
    const hit = items.get(rowKey(row.category, row.name));
    return {
      ...row,
      category: categories.get(normKey(row.category)) ?? row.category,
      match: hit ? 'update' : 'new',
      matchId: hit ? hit._id : null,
      currentPrice: hit ? hit.price : null,
    };
  });
}

export function rowToImportRow(row) {
  const variants = Array.isArray(row.variants) ? row.variants : [];
  const price = row.price ?? variants[0]?.price;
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

export function commitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  return {
    noPrice: included.filter((r) => r.price == null && !(r.variants?.length)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
  };
}
