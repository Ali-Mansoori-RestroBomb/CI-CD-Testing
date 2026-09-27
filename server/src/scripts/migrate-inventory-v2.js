import mongoose from 'mongoose';
import LegacyIngredient from '../models/Ingredient.js';
import LegacyPreparation from '../models/Preparation.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import StockLogV2 from '../models/v2/StockLog.js';
import { createIngredient, applyStockChange, verifyLedgerInvariant } from '../services/v2/stockLedger.service.js';
import LegacyRecipe from '../models/Recipe.js';
import MenuItem from '../models/MenuItem.js';
import PackagingRule from '../models/PackagingRule.js';
import RecipeV2 from '../models/v2/Recipe.js';
import LegacyStockLog from '../models/StockLog.js';
import Restaurant from '../models/Restaurant.js';
import LegacyPurchaseOrder from '../models/PurchaseOrder.js';
import PurchaseOrderV2 from '../models/v2/PurchaseOrder.js';

/**
 * Seed a count cadence from stock value: expensive stock is counted often,
 * dry goods rarely. Owners can change it afterwards; this is only a starting
 * point so nobody faces 200 blank cadence fields on day one.
 */
function seedCadence(ing) {
  if (ing.isPackaging) return 'monthly';
  const value = (Number(ing.currentStock) || 0) * (Number(ing.costPerUnit) || 0);
  if (value >= 5000) return 'daily';
  if (value >= 500) return 'weekly';
  return 'monthly';
}

/**
 * Copy legacy ingredients AND preparations into ingredients_v2.
 * Idempotent: rows already carrying a matching legacyId are skipped.
 *
 * Opening balances go through createIngredient, so every migrated row has a
 * ledger entry and the invariant holds before anything reads the collection.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ created: number, skipped: number, repaired: number }>}
 */
export async function migrateIngredients(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let created = 0;
  let skipped = 0;
  let repaired = 0;

  // A row counts as migrated only if it is COMPLETE. A crash between
  // createIngredient's document write and its ledger write leaves a row with a
  // legacyId and zero ledger rows — verifyLedgerInvariant reads 0 === 0 and
  // passes it, and a plain legacyId check would skip it forever, silently
  // losing that ingredient's opening balance.
  const existing = await IngredientV2.find({ restaurantId: rid })
    .select('_id legacyId')
    .lean();
  const existingByLegacy = new Map(
    existing.filter((e) => e.legacyId).map((e) => [String(e.legacyId), e]),
  );
  const withLedger = new Set(
    (await StockLogV2.distinct('ingredientId', { restaurantId: rid })).map(String),
  );

  const legacyIngredients = await LegacyIngredient.find({ restaurantId: rid }).lean();
  for (const ing of legacyIngredients) {
    const prior = existingByLegacy.get(String(ing._id));
    if (prior) {
      const opening = Number(ing.currentStock) || 0;
      if (opening !== 0 && !withLedger.has(String(prior._id))) {
        try {
          await applyStockChange(rid, [{ ingredientId: prior._id, delta: opening }], {
            type: 'purchase',
            referenceType: 'opening_balance',
            note: 'Opening balance (repaired after an interrupted migration)',
          });
          repaired++;
        } catch (err) {
          // 11000 = another process repaired this row between our read and our
          // write. The opening balance exists exactly once, which is the goal —
          // so this is a successful no-op, not a failure.
          if (err?.code !== 11000) throw err;
        }
      }
      skipped++;
      continue;
    }
    await createIngredient(rid, {
      name: ing.name,
      unit: ing.unit,
      kind: ing.kind === 'made' ? 'made' : 'bought',
      purchaseUnit: ing.purchase?.unit,
      packSize: ing.purchase?.stockPerUnit,
      packLabel: ing.purchase?.packLabel,
      cost: ing.costPerUnit || 0,
      par: ing.minimumStock || 0,
      suggestedPar: ing.suggestedMinimumStock ?? null,
      suggestedParAt: ing.suggestedMinimumStockAt ?? null,
      suggestedParBasis: ing.suggestedMinimumStockBasis ?? null,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: seedCadence(ing),
      isPackaging: ing.isPackaging === true,
      category: ing.category || 'Other',
      categoryId: ing.categoryId || null,
      supplierId: ing.supplierId,
      expiryDate: ing.expiryDate || null,
      isActive: ing.isActive !== false,
      stock: Number(ing.currentStock) || 0,
      legacyId: ing._id,
      legacySource: 'ingredient',
    });
    created++;
  }

  // Preparations become made ingredients. They hold no stock today, so they
  // start at zero and are stocked by their first production batch.
  const preparations = await LegacyPreparation.find({ restaurantId: rid }).lean();
  for (const prep of preparations) {
    // Preparations always migrate at stock: 0, so there is no opening balance
    // to lose — a plain skip is correct here, no repair branch needed.
    if (existingByLegacy.has(String(prep._id))) { skipped++; continue; }
    await createIngredient(rid, {
      name: prep.name,
      unit: 'piece',
      kind: 'made',
      cost: prep.calculatedCost || 0,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: 'weekly',
      category: prep.category || 'Other',
      isActive: prep.isActive !== false,
      stock: 0,
      legacyId: prep._id,
      legacySource: 'preparation',
    });
    created++;
  }

  return { created, skipped, repaired };
}

/** legacy ingredient/preparation _id → v2 ingredient _id */
async function buildIdMap(rid) {
  const rows = await IngredientV2.find({ restaurantId: rid }).select('_id legacyId').lean();
  return new Map(rows.filter((r) => r.legacyId).map((r) => [String(r.legacyId), r._id]));
}

function mapLines(sourceLines, idMap) {
  const out = [];
  for (const l of sourceLines) {
    const newId = idMap.get(String(l.ingredientId));
    if (!newId) continue; // ingredient never migrated (deleted or another tenant)
    out.push({
      ingredientId: newId,
      qty: Number(l.quantity) || 0,
      unit: l.unit,
      ...(Array.isArray(l.variantQuantities) && l.variantQuantities.length
        ? {
            variants: l.variantQuantities.map((v) => ({
              key: v.variantKey, label: v.variantLabel, qty: Number(v.quantity) || 0,
            })),
          }
        : {}),
    });
  }
  return out;
}

/**
 * Convert all five legacy link types plus productionRecipe into recipes_v2.
 * Idempotent via the unique (restaurantId, scope, match) index — an existing
 * document for the same key is counted as skipped, never overwritten. Within
 * a single run, a second construct targeting the same (scope, match) MERGES
 * its lines into the first instead of losing them — legacy runs recipe
 * deduction and packaging deduction as separate additive pipelines, so a dish
 * carrying both a Recipe and a dish-scoped PackagingRule must end up with
 * both sets of lines in its one v2 rule.
 *
 * A stockLink with no `unit` is FLAGGED rather than migrated: those rows
 * silently deduct one whole base unit per sale today (toBaseQuantity falls
 * back to factor 1), and migrating them faithfully would carry the bug across.
 * A stockLink on an item whose Recipe already has ingredient lines is neither
 * flagged nor converted: legacy skips it outright (inventory.service.js:84,
 * stockLink only fires when the recipe does not deduct), so migrating it would
 * both double-deduct and mislead an owner into "fixing" a link that never ran.
 *
 * `converted` counts legacy links that reached a terminal "represented in v2"
 * state — created, merged into an existing run's document, or already present
 * from a previous run — regardless of how many v2 documents that produced.
 * This is what Task 11's reconciliation gate checks:
 * `converted + flagged.length + dropped.length === expected`. Comparing
 * `RecipeV2.countDocuments()` to `expected` instead would be structurally
 * wrong once merging is possible (N links → 1 document).
 *
 * Three outcomes beyond a clean conversion:
 * - `flagged`  — a human must fix it before it can convert. Counted by
 *   Task 11's reconciliation gate.
 * - `dropped`  — the link's ingredient no longer exists, so there is nothing
 *   to convert. Counted by Task 11's reconciliation gate.
 * - `partial`  — the rule converted, but at least one of its lines pointed at
 *   a missing ingredient. Excluded from Task 11's reconciliation because the
 *   rule itself did convert (it still counts toward `converted`); recorded
 *   so the loss is visible in the operator's report rather than silent.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ created: number, merged: number, skipped: number, converted: number,
 *   flagged: Array<{ reason: string, ref: string, detail: string }>,
 *   dropped: Array<{ reason: string, ref: string, detail: string }>,
 *   partial: Array<{ reason: string, ref: string, detail: string }> }>}
 */
export async function migrateRecipes(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);
  const flagged = [];
  const dropped = [];
  const partial = [];
  let created = 0;
  let merged = 0;
  let skipped = 0;
  let converted = 0;

  // Keys this run has already created, so a second construct targeting the same
  // (scope, match) merges its lines instead of silently losing them. Legacy runs
  // recipe and packaging deduction as separate additive pipelines, so a dish
  // carrying both must end up with both sets of lines.
  const createdThisRun = new Map(); // `${scope}|${match}` -> RecipeV2 _id

  const upsert = async (scope, match, lines, yieldVal, legacySource, legacyId) => {
    const key = `${scope}|${match || ''}`;

    const mine = createdThisRun.get(key);
    if (mine) {
      await RecipeV2.updateOne({ _id: mine }, { $push: { lines: { $each: lines } } });
      merged++;
      converted++;
      return;
    }

    const exists = await RecipeV2.findOne({ restaurantId: rid, scope, match: match || '' }).lean();
    if (exists) {
      // Written by a previous run. Idempotent: never overwrite, never re-merge.
      skipped++;
      converted++;
      return;
    }

    const doc = await RecipeV2.create({
      restaurantId: rid, scope, match: match || '', lines,
      yield: yieldVal || 1, legacySource, legacyId: legacyId || null,
    });
    createdThisRun.set(key, doc._id);
    created++;
    converted++;
  };

  // 1. Recipes → scope: item
  for (const r of await LegacyRecipe.find({ restaurantId: rid }).lean()) {
    if (!(r.ingredients || []).length) continue; // empty shell, nothing to convert
    const lines = mapLines(r.ingredients, idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(r.menuItemId),
        detail: 'Recipe references ingredients that no longer exist',
      });
      continue;
    }
    await upsert('item', String(r.menuItemId), lines, r.yield, 'recipe', r._id);
    const lost = r.ingredients.length - lines.length;
    if (lost > 0) {
      partial.push({
        reason: 'ingredient_not_migrated',
        ref: String(r.menuItemId),
        detail: `Recipe converted, but ${lost} of its ${r.ingredients.length} lines point at a missing ingredient`,
      });
    }
  }

  // 2. MenuItem.stockLink → scope: item (one line) · modifier links → scope: option
  const menuItems = await MenuItem.find({ restaurantId: rid })
    .select('_id name stockLink modifierGroups')
    .lean();

  // Legacy skips a stockLink whenever the item's recipe has ingredient lines
  // (inventory.service.js:84). Migrating it would double-deduct, so it is not a
  // conversion at all — and Task 11's expected count excludes it to match.
  const itemsWithDeductingRecipe = new Set(
    (await LegacyRecipe.find({ restaurantId: rid }).select('menuItemId ingredients').lean())
      .filter((r) => (r.ingredients || []).length > 0)
      .map((r) => String(r.menuItemId)),
  );

  const seenOptionLabels = new Set();
  for (const mi of menuItems) {
    const sl = mi.stockLink;
    if (sl?.ingredientId) {
      if (itemsWithDeductingRecipe.has(String(mi._id))) {
        // Superseded by the recipe — legacy never executes it. Not converted,
        // not flagged, not dropped. Flagging it would tell an owner to fix a
        // link that does nothing.
      } else if (!sl.unit) {
        flagged.push({
          reason: 'stock_link_missing_unit',
          ref: String(mi._id),
          detail: `"${mi.name}" links to an ingredient with no entry unit — deducts one whole base unit per sale today. Set a unit before migrating.`,
        });
      } else {
        const stockLinkSource = [{
          ingredientId: sl.ingredientId,
          quantity: sl.quantityPerSale ?? 1,
          unit: sl.unit,
          variantQuantities: sl.variantQuantities,
        }];
        const lines = mapLines(stockLinkSource, idMap);
        if (lines.length) {
          await upsert('item', String(mi._id), lines, 1, 'stock_link', mi._id);
          const lost = stockLinkSource.length - lines.length;
          if (lost > 0) {
            partial.push({
              reason: 'ingredient_not_migrated',
              ref: String(mi._id),
              detail: `"${mi.name}" stock link converted, but ${lost} of its ${stockLinkSource.length} lines point at a missing ingredient`,
            });
          }
        } else {
          dropped.push({ reason: 'ingredient_not_migrated', ref: String(mi._id), detail: `"${mi.name}" stock link points at a missing ingredient` });
        }
      }
    }

    for (const g of mi.modifierGroups || []) {
      for (const o of g.options || []) {
        if (!o.label || seenOptionLabels.has(o.label)) continue;
        const link = o.ingredientLink;
        const prepId = o.preparationId;
        const sized = (o.variantLinks || []).filter((v) => v?.variantKey && v?.ingredientId);
        if (!link?.ingredientId && !prepId && !sized.length) continue;
        seenOptionLabels.add(o.label);

        // The legacy engine fires BOTH the preparation BOM and the ingredientLink
        // when an option carries both (see inventory.service.js:143 and :154), so
        // the converted rule must hold both kinds of line. v2 permits exactly one
        // rule per (scope, match), so they merge rather than compete.
        const sourceLines = [];
        // A preparation is a made ingredient now, so the option consumes one unit
        // of the mix itself — the mix's own BOM is a separate production rule.
        if (prepId) sourceLines.push({ ingredientId: prepId, quantity: 1 });
        // Legacy resolveOptionStockLink: a sized line uses ONLY its size's link;
        // the generic link is the no-size fallback. v2 has no "only when unsized"
        // condition, so with sizes present the generic link is reported, not
        // converted — it is deliberately excluded from sourceLines so it never
        // counts toward a "lost line" below.
        if (link?.ingredientId && !sized.length) {
          sourceLines.push({ ingredientId: link.ingredientId, quantity: link.quantity, unit: link.unit });
        }

        // mapLines drops unmapped ingredients, so pairing sized[] to its output
        // by index would misalign a size onto the wrong ingredient the moment one
        // link doesn't map — resolve each size's line on its own instead.
        const sizedLines = [];
        for (const v of sized) {
          const [l] = mapLines([{ ingredientId: v.ingredientId, quantity: v.quantity, unit: v.unit }], idMap);
          if (l) sizedLines.push({ ...l, when: { orderType: null, variantKey: v.variantKey } });
        }

        const lines = [...mapLines(sourceLines, idMap), ...sizedLines];
        const lost = sourceLines.length + sized.length - lines.length;
        // Only claim the size-specific stock "moved" once at least one sized
        // line actually converted — if every sized link failed to map, nothing
        // moved, and the option falls through to `dropped` below instead.
        if (link?.ingredientId && sizedLines.length) {
          partial.push({
            reason: 'option_generic_link_with_sizes',
            ref: o.label,
            detail: `Add-on "${o.label}": size-specific stock moved; the no-size fallback was not, because v2 cannot express "only when no size". Check unsized dishes that use this add-on.`,
          });
        }
        if (lines.length) {
          const legacySource = sized.length && !prepId ? 'variant_link' : (prepId ? 'preparation_link' : 'ingredient_link');
          await upsert('option', o.label, lines, 1, legacySource, null);
          // The rule converted, so it counts as `actual` in Task 11's gate — but
          // a line went missing. Record it in `partial` (which the gate ignores)
          // so the loss surfaces in the operator's report instead of vanishing.
          if (lost > 0) {
            partial.push({
              reason: 'ingredient_not_migrated',
              ref: o.label,
              detail: `Add-on "${o.label}" converted, but ${lost} of its ${sourceLines.length + sized.length} lines point at a missing ingredient or mix`,
            });
          }
        } else {
          dropped.push({ reason: 'ingredient_not_migrated', ref: o.label, detail: `Add-on "${o.label}" points at a missing ingredient or mix` });
        }
      }
    }
  }

  // 3. PackagingRule → scope bill | order_type | item
  for (const pr of await PackagingRule.find({ restaurantId: rid, active: true }).lean()) {
    // A v2 recipe line now carries its own condition (Task 1's `lines[].when`),
    // so a rule that applies to one order type or one size converts rather
    // than being refused. The legacy condition sits on the RULE and the v2
    // condition sits on the LINE, so it is copied onto every line this rule
    // becomes.
    //
    // Three cases still cannot be held. The first two mirror RecipeSchema's
    // pre('validate') hook (server/src/models/v2/Recipe.js) and are rejected
    // for the schema's own reason — a condition that could never fire:
    //   - a variant condition on a bill or order_type rule — that rule is
    //     collected once per order with no variant in context (see the
    //     "Once per ORDER" resolution in orderScopes.js), so the line could
    //     never fire.
    //   - an order-type condition on an order_type rule — that rule already
    //     matches one order type via its own `match`, so a line-level
    //     order-type condition on top of it is redundant at best and, if it
    //     names a different order type, a contradiction that would silently
    //     never fire at worst.
    // That hook is document middleware and does NOT run on the
    // `updateOne`/`$push` merge path below, so both checks are done
    // explicitly here rather than relied upon to reject them downstream.
    // Neither combination is reachable through either writer of PackagingRule
    // today: packagingRule.controller.js nulls variantMatch/orderTypeMatch
    // whenever scope !== 'dish' (create and update), and setup-radhe-packaging.js
    // only ever writes scope: 'dish' in the first place. But a migration must
    // not throw uncaught and leave a partial write if some future writer
    // produces one anyway.
    //
    // The third case is NOT a schema mirror — it is the one place the schema
    // and legacy EXECUTION disagree. Legacy packaging.service.js's `bill`
    // branch (computeDeltas) applies every item unconditionally and never
    // reads `rule.orderTypeMatch` at all — only the `dish` branch checks it.
    // So a bill-scope rule that somehow carries an `orderTypeMatch` (not
    // reachable through today's writers, same caveat as above) has always
    // deducted on every order type in production. The v2 engine, unlike
    // legacy, DOES honour `when.orderType` uniformly across every scope
    // (conditionHolds in orderScopes.js) — the schema allows it there on
    // purpose, for a genuinely new "one bag, delivery only" rule (see
    // Recipe.test.js (cond-h)). Migrating a legacy value into that field would
    // silently narrow what a live outlet deducts — the bag would stop being
    // bought for dine-in and counter orders it used to be bought for. Refusing
    // is safer than guessing which behaviour the rule was actually relying on.
    const when = {
      orderType: pr.orderTypeMatch || null,
      variantKey: pr.variantMatch || null,
    };
    const scope = pr.scope === 'dish' ? 'item' : pr.scope; // 'bill' | 'order_type' | 'item'
    if (when.variantKey && (scope === 'bill' || scope === 'order_type')) {
      flagged.push({
        reason: 'packaging_rule_variant_on_order_scope',
        ref: String(pr.match || ''),
        detail: `Packaging rule applies to one size but is scoped per ${scope}, which is collected once per order with no size in context. Re-create it as a dish rule after cutover.`,
      });
      continue;
    }
    if (when.orderType && scope === 'order_type') {
      flagged.push({
        reason: 'packaging_rule_order_type_on_order_type',
        ref: String(pr.match || ''),
        detail: `Packaging rule already matches order type "${pr.match}" via its own scope — an order-type condition on top of that is either redundant or a contradiction, and a contradiction would silently never fire. Remove the condition before migrating.`,
      });
      continue;
    }
    if (when.orderType && scope === 'bill') {
      flagged.push({
        reason: 'packaging_rule_order_type_on_bill',
        ref: String(pr.match || ''),
        detail: `Packaging rule is scoped per bill but carries an order-type condition. Legacy ran bill-scope rules unconditionally on every order type (packaging.service.js never checks orderTypeMatch for scope "bill") — migrating this condition would make the v2 engine honour it and silently stop deducting for other order types. Remove the condition before migrating, or re-create it as an order_type rule after cutover if the restriction is actually wanted.`,
      });
      continue;
    }
    const lines = mapLines(pr.items || [], idMap).map((l) => ({ ...l, when }));
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(pr._id),
        detail: 'Packaging rule references ingredients that no longer exist',
      });
      continue;
    }
    await upsert(scope, pr.scope === 'bill' ? '' : String(pr.match || ''), lines, 1, 'packaging_rule', pr._id);
    const lost = (pr.items || []).length - lines.length;
    if (lost > 0) {
      partial.push({
        reason: 'ingredient_not_migrated',
        ref: String(pr._id),
        detail: `Packaging rule converted, but ${lost} of its ${(pr.items || []).length} lines point at a missing ingredient`,
      });
    }
  }

  // 4. Ingredient.productionRecipe → scope: production, keyed by the v2 made ingredient
  const madeLegacy = await LegacyIngredient.find({
    restaurantId: rid,
    'productionRecipe.components.0': { $exists: true },
  }).lean();
  for (const m of madeLegacy) {
    const newId = idMap.get(String(m._id));
    if (!newId) continue;
    const lines = mapLines(m.productionRecipe.components || [], idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(newId),
        detail: `"${m.name}" production recipe references components that no longer exist`,
      });
      continue;
    }
    await upsert('production', String(newId), lines, m.productionRecipe.batchYield, 'production_recipe', m._id);
    const lost = (m.productionRecipe.components || []).length - lines.length;
    if (lost > 0) {
      partial.push({
        reason: 'ingredient_not_migrated',
        ref: String(newId),
        detail: `"${m.name}" production recipe converted, but ${lost} of its ${(m.productionRecipe.components || []).length} lines point at a missing ingredient`,
      });
    }
  }

  // 5. Preparation BOM → scope: production, keyed by the migrated mix.
  //    Without this a mix reaches v2 with no components and no batch yield, so
  //    "make a batch" has nothing to consume and the mix can never be stocked.
  //    Task 8 migrated each Preparation with legacyId = prep._id, so idMap
  //    resolves it the same way it resolves an ingredient.
  for (const prep of await LegacyPreparation.find({ restaurantId: rid }).lean()) {
    if (!(prep.ingredients || []).length) continue; // no BOM defined yet — nothing to convert
    const mixId = idMap.get(String(prep._id));
    if (!mixId) continue;
    const lines = mapLines(prep.ingredients || [], idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(mixId),
        detail: `Mix "${prep.name}" has no convertible components`,
      });
      continue;
    }
    await upsert('production', String(mixId), lines, prep.yield, 'production_recipe', prep._id);
    const lost = (prep.ingredients || []).length - lines.length;
    if (lost > 0) {
      partial.push({
        reason: 'ingredient_not_migrated',
        ref: String(mixId),
        detail: `Mix "${prep.name}" converted, but ${lost} of its ${(prep.ingredients || []).length} lines point at a missing ingredient`,
      });
    }
  }

  return { created, merged, skipped, converted, flagged, dropped, partial };
}

/**
 * Copy legacy stock history into stocklogs_v2, then rewrite each ingredient's
 * opening_balance row so that history + opening still equals live stock.
 *
 * The legacy ledger does NOT sum to currentStock — ingredients were created
 * with a stock figure and no row. The opening row absorbs exactly that
 * difference, which is what makes the invariant true for migrated outlets.
 *
 * Idempotent: rows already carrying `legacyId` are not copied twice.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ copied: number, reconciled: number, negativeOpenings: number }>}
 *   `negativeOpenings` counts ingredients whose legacy history claimed more
 *   movement than their stock figure supported — the resulting opening row is
 *   negative and written as `adjustment`, not `purchase`. A non-zero count
 *   means those ingredients' legacy ledger and stock disagreed and an
 *   operator should look at them.
 */
export async function migrateLedger(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);

  const alreadyCopied = await StockLogV2.find({ restaurantId: rid, referenceType: 'migration' })
    .select('legacyId')
    .lean();
  const done = new Set(alreadyCopied.map((r) => String(r.legacyId)));

  const legacyRows = await LegacyStockLog.find({ restaurantId: rid }).lean();
  const toInsert = [];
  for (const row of legacyRows) {
    if (done.has(String(row._id))) continue;
    const newIngId = idMap.get(String(row.ingredientId));
    if (!newIngId) continue;
    toInsert.push({
      restaurantId: rid,
      ingredientId: newIngId,
      type: row.type,
      quantity: Number(row.quantity) || 0,
      unit: row.unit,
      referenceType: 'migration',
      // Preserved so a stock report / COGS reader can tell a migrated cancel
      // give-back from a migrated sale — do not fold this into `referenceType`
      // above, which is the idempotency and rollback key (see docstring).
      ...(row.referenceType ? { legacyReferenceType: row.referenceType } : {}),
      note: row.note,
      performedBy: row.performedBy,
      createdAt: row.createdAt,
      legacyId: row._id,
    });
  }
  if (toInsert.length) await StockLogV2.insertMany(toInsert, { ordered: false });

  // Reconcile: opening = stock - (everything except the opening row)
  let reconciled = 0;
  let negativeOpenings = 0;
  const ingredients = await IngredientV2.find({ restaurantId: rid }).select('_id stock').lean();
  for (const ing of ingredients) {
    const rows = await StockLogV2.find({ ingredientId: ing._id }).select('quantity referenceType').lean();
    const history = rows
      .filter((r) => r.referenceType !== 'opening_balance')
      .reduce((s, r) => s + (Number(r.quantity) || 0), 0);
    const needed = Math.round(((Number(ing.stock) || 0) - history) * 1000) / 1000;

    await StockLogV2.deleteMany({ ingredientId: ing._id, referenceType: 'opening_balance' });
    if (needed !== 0) {
      // A negative remainder means the legacy history over-explains stock — the
      // ledger claims more movement than the stock figure supports. That is a
      // correction, not a receipt: writing it as a `purchase` would put a
      // negative number in the Stock Report's Purchased column.
      const isShortfall = needed < 0;
      await StockLogV2.create({
        restaurantId: rid,
        ingredientId: ing._id,
        type: isShortfall ? 'adjustment' : 'purchase',
        quantity: needed,
        referenceType: 'opening_balance',
        note: isShortfall
          ? 'Opening balance (negative: legacy history exceeded stock at migration)'
          : 'Opening balance (reconciled at migration)',
      });
      if (isShortfall) negativeOpenings++;
    }
    reconciled++;
  }

  return { copied: toInsert.length, reconciled, negativeOpenings };
}

/**
 * Slice 6, D10: an order still on its way at cutover must be receivable
 * afterwards, so open POs move across. Received and cancelled POs are history.
 * They stay in legacy, and Reports (Slice 7) reads them there.
 *
 * Pack ingredients (packSize > 1) are copied but FLAGGED, never converted:
 * legacy ReceiveModal stored receivedQty in packs for them, and legacy
 * orderedQty's unit is ambiguous, while v2 lines are in stock units (D5).
 * There is no safe way to tell which a legacy figure is, so a human checks
 * each flagged PO before receiving against it.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ copied: number, skipped: Array<{ poNumber, reason }>, flagged: Array<{ poNumber, reason }> }>}
 */
export async function migratePurchaseOrders(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);
  const done = new Set((await PurchaseOrderV2.find({ restaurantId: rid, legacyId: { $exists: true } }).select('legacyId').lean())
    .map((p) => String(p.legacyId)));
  const open = await LegacyPurchaseOrder.find({ restaurantId: rid, status: { $in: ['draft', 'sent', 'partial'] } }).lean();

  let copied = 0;
  const skipped = [];
  const flagged = [];
  const PACK_FLAG = 'check quantity units — pack ingredient';
  for (const po of open) {
    if (done.has(String(po._id))) continue;
    const lines = [];
    const dropped = [];
    for (const it of po.items || []) {
      const v2Id = idMap.get(String(it.ingredientId));
      if (!v2Id) { dropped.push(it.ingredientName || String(it.ingredientId)); continue; }
      lines.push({
        ingredientId: v2Id, name: it.ingredientName || '',
        orderedQty: Number(it.orderedQty) || 0, receivedQty: Number(it.receivedQty) || 0, unitCost: Number(it.unitCost) || 0,
      });
    }
    if (dropped.length) skipped.push({ poNumber: po.poNumber, reason: `No v2 ingredient for: ${dropped.join(', ')}` });
    if (!lines.length) continue;

    // Snapshot name/unit/packSize/purchaseUnit from the v2 ingredient (current
    // truth), falling back to the legacy ingredientName only if it is somehow
    // missing. Batched in one query per PO rather than per line.
    const ingRows = await IngredientV2.find({ _id: { $in: lines.map((l) => l.ingredientId) } })
      .select('name unit packSize purchaseUnit')
      .lean();
    const ingById = new Map(ingRows.map((r) => [String(r._id), r]));
    for (const line of lines) {
      const ing = ingById.get(String(line.ingredientId));
      line.name = ing?.name || line.name;
      line.unit = ing?.unit;
      line.packSize = ing?.packSize ?? null;
      line.purchaseUnit = ing?.purchaseUnit;
    }
    const hasPackLine = lines.some((l) => Number(l.packSize) > 1);

    const fields = {
      restaurantId: rid, supplierId: po.supplierId || null, poNumber: po.poNumber || `PO-L${String(po._id).slice(-6)}`,
      status: po.status, lines, totalAmount: Number(po.totalAmount) || 0,
      sentAt: po.sentAt || null, expectedDeliveryAt: po.expectedDeliveryAt || null, receivedAt: po.receivedAt || null,
      paymentStatus: po.paymentStatus || 'unpaid', paidExpenseId: po.paidExpenseId || null,
      // v2's `notes` is capped at maxlength 1000; an over-length legacy note
      // would otherwise throw a ValidationError and abort this PO.
      notes: typeof po.notes === 'string' ? po.notes.slice(0, 1000) : po.notes,
      legacyId: po._id,
    };

    // Ingredients, recipes and the ledger have already committed and verified
    // by the time this runs — one bad legacy PO must not blow up the whole
    // migration. Two known triggers: legacy's countDocuments()+1 poNumber
    // scheme collides under concurrency (v2 enforces uniqueness where legacy
    // didn't), and a concurrent/previous run may have already copied this
    // same legacyId.
    try {
      await PurchaseOrderV2.create(fields);
      copied += 1;
      if (hasPackLine) flagged.push({ poNumber: fields.poNumber, reason: PACK_FLAG });
    } catch (err) {
      if (err?.code === 11000) {
        const dupFields = Object.keys(err.keyPattern || err.keyValue || {});
        if (dupFields.includes('legacyId')) {
          // Another run already copied this PO. Already done, not an error.
          continue;
        }
        if (dupFields.includes('poNumber')) {
          const newNumber = `${fields.poNumber}-${String(po._id).slice(-4)}`;
          try {
            await PurchaseOrderV2.create({ ...fields, poNumber: newNumber });
            copied += 1;
            if (hasPackLine) flagged.push({ poNumber: newNumber, reason: PACK_FLAG });
            skipped.push({ poNumber: po.poNumber, reason: `Number already used; copied as ${newNumber}` });
          } catch (err2) {
            skipped.push({ poNumber: po.poNumber, reason: err2.message });
          }
          continue;
        }
      }
      skipped.push({ poNumber: po.poNumber, reason: err.message });
    }
  }
  return { copied, skipped, flagged };
}

/** Count the legacy link rows that SHOULD have produced a recipes_v2 document. */
async function countLegacyLinks(rid) {
  const [recipes, menuItems, packaging, made, mixes] = await Promise.all([
    LegacyRecipe.find({ restaurantId: rid }).select('ingredients').lean(),
    MenuItem.find({ restaurantId: rid }).select('stockLink modifierGroups').lean(),
    PackagingRule.countDocuments({ restaurantId: rid, active: true }),
    LegacyIngredient.countDocuments({
      restaurantId: rid, 'productionRecipe.components.0': { $exists: true },
    }),
    // Preparations with a BOM each become one production-scope rule.
    LegacyPreparation.countDocuments({
      restaurantId: rid, 'ingredients.0': { $exists: true },
    }),
  ]);

  // Count every CANDIDATE link, including ones that will be flagged or
  // dropped. The verify equation below accounts for those explicitly, so the
  // check stays meaningful without a single dangling reference aborting an
  // outlet that is otherwise fine.
  const recipeCount = recipes.filter((r) => (r.ingredients || []).length > 0).length;

  // Legacy skips a stockLink whenever the item's recipe has ingredient lines
  // (inventory.service.js:84), so such a link is never executed and is not a
  // conversion. migrateRecipes skips it for the same reason; both sides must
  // agree or the gate aborts a healthy outlet.
  const itemsWithDeductingRecipe = new Set(
    recipes.filter((r) => (r.ingredients || []).length > 0).map((r) => String(r.menuItemId)),
  );

  let stockLinks = 0;
  const optionLabels = new Set();
  for (const mi of menuItems) {
    if (mi.stockLink?.ingredientId && !itemsWithDeductingRecipe.has(String(mi._id))) stockLinks++;
    for (const g of mi.modifierGroups || []) {
      for (const o of g.options || []) {
        // An option converts if it carries EITHER a preparation or an ingredient
        // link — the legacy engine fires both, and they merge into one rule.
        if (o.label && (o.ingredientLink?.ingredientId || o.preparationId)) optionLabels.add(o.label);
      }
    }
  }
  return recipeCount + stockLinks + optionLabels.size + packaging + made + mixes;
}

/**
 * The abort gate. Migration is only allowed to stand if BOTH hold:
 *   1. stock === sum(ledger) for every ingredient
 *   2. every legacy link is accounted for — converted, flagged for a human,
 *      or dropped because its ingredient is gone. Nothing vanishes silently.
 *
 * @param {string|ObjectId} restaurantId
 * @param {{ flagged: Array, dropped: Array }} recipesResult - from migrateRecipes
 */
export async function verifyMigration(restaurantId, recipesResult = { flagged: [], dropped: [] }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const ledger = await verifyLedgerInvariant(rid);

  // Reconcile CONVERSIONS, not documents. Several legacy links can merge into
  // one rule — a dish carrying both a recipe and a packaging rule is ordinary —
  // so comparing document counts would abort a healthy outlet.
  const expected = await countLegacyLinks(rid);
  const converted = recipesResult.converted || 0;
  const flagged = recipesResult.flagged?.length || 0;
  const dropped = recipesResult.dropped?.length || 0;
  const ruleCount = {
    ok: converted + flagged + dropped === expected,
    expected, converted, flagged, dropped,
    // `partial` is deliberately excluded — those rules DID convert; the field
    // records that one of their lines pointed at a missing ingredient.
    partial: recipesResult.partial?.length || 0,
  };

  return { ok: ledger.ok && ruleCount.ok, checks: { ledger, ruleCount } };
}

/**
 * Remove every v2 document for one restaurant. Legacy collections are never
 * touched, so a rolled-back outlet is exactly where it started.
 *
 * WARNING: this is an unconditional `deleteMany({ restaurantId })` across
 * IngredientV2, RecipeV2 and StockLogV2. It does not distinguish rows this
 * migration created from rows an owner created directly (e.g. an organic
 * ingredient added after cutover, which never carries a legacyId) — it
 * deletes ALL of them, regardless of origin. It must never be called against
 * an outlet that has already cut over to v2 and is trading on it; `runMigration`
 * guards both of those conditions before ever reaching this function, but a
 * direct call bypasses those guards entirely, so callers outside
 * `runMigration` must satisfy themselves first.
 *
 * @param {string|ObjectId} restaurantId
 */
export async function rollback(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [ledger, recipes, ingredients, purchaseOrders] = await Promise.all([
    StockLogV2.deleteMany({ restaurantId: rid }),
    RecipeV2.deleteMany({ restaurantId: rid }),
    IngredientV2.deleteMany({ restaurantId: rid }),
    // Only rows this migration created (they carry legacyId). An organic PO an
    // owner created directly through the v2 API has no legacyId and is never
    // touched, for the same reason organic ingredients are never touched.
    PurchaseOrderV2.deleteMany({ restaurantId: rid, legacyId: { $exists: true } }),
  ]);
  return {
    removed: {
      ingredients: ingredients.deletedCount || 0,
      recipes: recipes.deletedCount || 0,
      ledger: ledger.deletedCount || 0,
      purchaseOrders: purchaseOrders.deletedCount || 0,
    },
  };
}

/**
 * Full per-outlet migration. Runs the three copy phases, verifies, and rolls
 * back entirely on failure. Does NOT flip flags.inventoryV2 — that is a
 * deliberate manual step after a human reads the report.
 *
 * Verified at TWO points, not one:
 *
 * 1. BEFORE migrateLedger. migrateLedger's reconcile step recomputes
 *    `opening_balance = stock - history` for every ingredient on EVERY
 *    call — that is its job, so that legacy stock history plus the opening
 *    remainder always equals live stock. Run unconditionally ahead of a
 *    check, it would silently heal any stock/ledger mismatch before that
 *    check ever saw it, turning the invariant check into a tautology that
 *    can never abort a corrupted outlet. The invariant already holds right
 *    after migrateIngredients for a healthy run (createIngredient writes
 *    the opening balance itself — see Task 8), so checking here loses
 *    nothing for the happy path while staying a real gate for the
 *    corrupted one. On failure migrateLedger is skipped entirely: rollback
 *    deletes every v2 row anyway, so copying legacy history into rows
 *    about to be dropped would be wasted work.
 *
 * 2. AFTER migrateLedger, on the state that actually ships. This cannot
 *    fail today — migrateLedger's reconciliation guarantees the invariant
 *    by construction — but "guaranteed by construction" is exactly the
 *    assumption that made the pre-fix single check (point 1, run AFTER
 *    migrateLedger) a tautology. A future edit to migrateLedger (batching,
 *    an early return for `needed === 0`, a partial-loop failure that
 *    doesn't throw) could silently break that guarantee, and without this
 *    second check the operator's report would read as validated when
 *    nothing had actually validated the shipped state. Cheap insurance,
 *    kept even though it is redundant with point 1 today.
 *
 * @param {string|ObjectId} restaurantId
 */
export async function runMigration(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));

  // An outlet already trading on v2 must never be re-migrated. The plan forbids
  // this script from SETTING flags.inventoryV2; refusing to run when it is
  // already set is the symmetric half of that rule. Without this, a
  // verification failure would roll back — deleting inventory the outlet is
  // actively using, including rows that never came from legacy at all.
  const restaurant = await Restaurant.findById(rid).select('flags.inventoryV2').lean();
  if (restaurant?.flags?.inventoryV2 === true) {
    return {
      ok: false,
      refused: true,
      reason: 'This outlet is already live on inventory v2. Re-migrating would destroy data it is actively using. Disable flags.inventoryV2 first if you genuinely intend to re-migrate.',
      ingredients: null, recipes: null, ledger: null, purchaseOrders: null, verification: null, rolledBack: false,
    };
  }

  // A re-run after a partial (pre-cutover) migration is legitimate and
  // idempotent: every row carrying a legacyId is, by construction, exactly
  // reproducible from legacy data, so rolling those back and re-migrating
  // loses nothing. An ORGANIC row — no legacyId, e.g. an ingredient the owner
  // created directly through the v2 API — is different: it has no legacy
  // origin, this invocation did not create it and cannot reproduce it, so an
  // automatic rollback would delete it outright. On failure we only skip
  // rollback when such rows exist, and hand it to a human instead.
  const preExisting = await IngredientV2.countDocuments({
    restaurantId: rid,
    legacyId: { $exists: false },
  });

  const ingredients = await migrateIngredients(restaurantId);
  const recipes = await migrateRecipes(restaurantId);

  // Verify BEFORE migrateLedger. Its reconciliation recomputes every opening
  // row as (stock - history), which unconditionally restores the invariant —
  // so a check placed after it could never fail, whatever it was handed.
  const verification = await verifyMigration(restaurantId, recipes);
  if (!verification.ok) {
    if (preExisting > 0) {
      return {
        ok: false, ingredients, recipes, ledger: null, purchaseOrders: null, verification,
        rolledBack: false,
        rollbackSkipped: `Verification failed, but ${preExisting} v2 ingredient(s) with no legacy origin already existed before this run. Refusing to roll back automatically — that would delete rows this invocation did not create and cannot reproduce. Investigate, then use rollback() deliberately if appropriate.`,
      };
    }
    await rollback(restaurantId);
    return { ok: false, ingredients, recipes, ledger: null, purchaseOrders: null, verification, rolledBack: true };
  }

  const ledger = await migrateLedger(restaurantId);

  // And verify again AFTER, on the state that actually ships. This cannot fail
  // today, because migrateLedger's reconciliation guarantees it by construction
  // — but that same "guaranteed by construction" reasoning is what made the
  // first check a tautology. This is the insurance against a future edit.
  const finalLedger = await verifyLedgerInvariant(restaurantId);
  const checks = { ...verification.checks, finalLedger };

  if (!finalLedger.ok) {
    if (preExisting > 0) {
      return {
        ok: false, ingredients, recipes, ledger, purchaseOrders: null,
        verification: { ok: false, checks },
        rolledBack: false,
        rollbackSkipped: `Verification failed, but ${preExisting} v2 ingredient(s) with no legacy origin already existed before this run. Refusing to roll back automatically — that would delete rows this invocation did not create and cannot reproduce. Investigate, then use rollback() deliberately if appropriate.`,
      };
    }
    await rollback(restaurantId);
    return {
      ok: false, ingredients, recipes, ledger, purchaseOrders: null,
      verification: { ok: false, checks },
      rolledBack: true,
    };
  }

  const purchaseOrders = await migratePurchaseOrders(restaurantId);

  return {
    ok: true, ingredients, recipes, ledger, purchaseOrders,
    verification: { ok: true, checks },
    rolledBack: false,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId) { console.error('Usage: node src/scripts/migrate-inventory-v2.js <restaurantId>'); process.exit(1); }

  await mongoose.connect(uri);
  const result = await runMigration(restaurantId);
  console.log(JSON.stringify(result, null, 2));
  if (result.refused) {
    console.log(`\nREFUSED — nothing was written.\n${result.reason}`);
    await mongoose.disconnect();
    process.exit(1);
  }
  if (result.recipes?.flagged.length) {
    console.log(`\n${result.recipes.flagged.length} link(s) need a human before they can migrate:`);
    for (const f of result.recipes.flagged) console.log(`  - [${f.reason}] ${f.detail}`);
  }
  if (result.recipes?.dropped.length) {
    console.log(`\n${result.recipes.dropped.length} link(s) dropped — their ingredient no longer exists:`);
    for (const d of result.recipes.dropped) console.log(`  - ${d.detail}`);
  }
  if (result.recipes?.partial?.length) {
    console.log(`\n${result.recipes.partial.length} rule(s) converted with a missing line:`);
    for (const p of result.recipes.partial) console.log(`  - ${p.detail}`);
  }
  if (result.purchaseOrders?.skipped?.length) {
    console.log(`\n${result.purchaseOrders.skipped.length} purchase order(s) skipped:`);
    for (const s of result.purchaseOrders.skipped) console.log(`  - [${s.poNumber}] ${s.reason}`);
  }
  if (result.purchaseOrders?.flagged?.length) {
    console.log(`\n${result.purchaseOrders.flagged.length} purchase order(s) copied but need a human before anyone receives against them:`);
    for (const f of result.purchaseOrders.flagged) console.log(`  - [${f.poNumber}] ${f.reason}`);
  }
  if (result.ok) {
    console.log('\nMigration verified. Flip flags.inventoryV2 manually when ready.');
  } else if (result.rolledBack) {
    console.log('\nMigration FAILED verification and was rolled back. Nothing changed.');
  } else {
    console.log(`\nMigration FAILED verification and was NOT rolled back.\n${result.rollbackSkipped}`);
  }
  await mongoose.disconnect();
  process.exit(result.ok ? 0 : 1);
}
