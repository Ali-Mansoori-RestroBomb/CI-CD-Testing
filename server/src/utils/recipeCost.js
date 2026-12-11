/**
 * Pure helper — no Mongo dependency.
 *
 * @param {Array<{ingredientId, quantity, unit?, variantQuantities?}>} lines
 * @param {Record<string, number>} costByIngredientId  — { [id.toString()]: costPerUnit }
 * @param {number} yieldVal  — recipe/preparation yield (portions); 0 treated as 1
 * @param {{ resolveQty?: (line) => number }} options
 *   resolveQty — optional override: return base-unit quantity for a line
 *                (Task 3 will inject unit-conversion here; default = line.quantity)
 * @returns {number} per-portion cost
 */
export function computeRecipeCost(lines = [], costByIngredientId = {}, yieldVal = 1, { resolveQty } = {}) {
  const y = Number(yieldVal) || 1;
  let total = 0;
  for (const line of lines) {
    const qty = resolveQty ? Number(resolveQty(line)) || 0 : Number(line.quantity) || 0;
    const cost = Number(costByIngredientId[String(line.ingredientId)]) || 0;
    total += qty * cost;
  }
  return total / y;
}
