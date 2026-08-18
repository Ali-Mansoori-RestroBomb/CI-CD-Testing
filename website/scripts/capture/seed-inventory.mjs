/**
 * Gives the capture tenant recipes and a counted stock register to photograph.
 *
 * Run with:
 *   node scripts/capture/seed-inventory.mjs
 *
 * seedDemoData.js seeds ingredients but no recipes, so /inventory → Recipes
 * renders "No recipes created yet" — a real screen of an unused feature, which
 * is the one thing a product screenshot must never be. Same for the daily
 * register: every closing box empty and every variance a dash reads as a form
 * nobody fills in, when the whole point of the page is the variance.
 *
 * Goes through the HTTP API rather than writing Mongo directly, on purpose.
 * Recipe cost is computed server-side by `computeRecipeCost` with unit
 * conversion (a line in grams against an ingredient priced per kg), and a
 * seeder that did that arithmetic itself would be publishing a number the
 * product does not actually produce. Let the product produce it.
 *
 * Quantities are a plausible cafe's, not a measured kitchen's — this is the
 * demo tenant, and every frame built from it is captioned "Demo data".
 *
 * Idempotent: recipes upsert on (restaurant, menu item), and the register
 * patch overwrites whatever that date already held.
 */
import { CAPTURE_ENV } from './env.mjs';

const API = CAPTURE_ENV.CAPTURE_API;

/**
 * Per portion, in each ingredient's OWN purchase unit — 0.018 kg of coffee
 * rather than the 18 g an owner would more naturally type.
 *
 * The line accepts its own unit and the server converts correctly (`Cappuccino`
 * costs the same ₹22.80 either way). The recipe *card* is what forces this:
 * InventoryPage.jsx renders `{ri.quantity} {ri.ingredientId?.unit}` — the
 * quantity from the line, the unit from the ingredient — so a line entered in
 * grams prints "Coffee Beans (Arabica): 18 kg". That is a display bug in the
 * product, and until it is fixed the only way to photograph this screen without
 * publishing a wrong number is to enter in the unit it insists on printing.
 */
const RECIPES = [
  {
    dish: 'Avocado Toast',
    lines: [
      ['Avocado', 1],
      ['Bread Loaf', 0.2],
      ['Olive Oil', 0.01],
      ['Butter', 0.01],
    ],
  },
  {
    dish: 'Eggs Benedict',
    lines: [
      ['Eggs', 0.17],
      ['Bread Loaf', 0.2],
      ['Butter', 0.03],
      ['Whipping Cream', 0.02],
    ],
  },
  {
    dish: 'Cappuccino',
    lines: [
      ['Coffee Beans (Arabica)', 0.018],
      ['Whole Milk', 0.15],
    ],
  },
  {
    dish: 'Latte',
    lines: [
      ['Coffee Beans (Arabica)', 0.018],
      ['Whole Milk', 0.22],
    ],
  },
  {
    dish: 'Pesto Pasta',
    lines: [
      ['Pasta (Penne)', 0.12],
      ['Olive Oil', 0.025],
      ['Cheese (Cheddar)', 0.025],
      ['Garlic', 0.008],
    ],
  },
  {
    dish: 'Margherita',
    lines: [
      ['All-Purpose Flour', 0.22],
      ['Mozzarella', 0.12],
      ['Tomato Sauce', 0.08],
      ['Olive Oil', 0.015],
    ],
  },
  {
    dish: 'Brownie Sundae',
    lines: [
      ['Ice Cream (Vanilla)', 0.12],
      ['Chocolate Syrup', 0.03],
      ['Butter', 0.025],
      ['Sugar', 0.04],
    ],
  },
  {
    dish: 'Pancakes',
    lines: [
      ['All-Purpose Flour', 0.12],
      ['Eggs', 0.08],
      ['Whole Milk', 0.12],
      ['Butter', 0.02],
      ['Sugar', 0.025],
    ],
  },

  /*
   * Everything below exists because of the Profitability table, which lists
   * every dish sold with revenue, cost and margin. A dish with no recipe costs
   * ₹0 and books a 100% margin, so a handful of recipes left fifteen rows
   * reading "₹0 · 100%" — a screen that makes the feature look broken rather
   * than unfilled. These cover the rest of what the demo tenant actually sells.
   *
   * Only dishes whose ingredients this tenant stocks. Fish Sizzler and Earl
   * Grey are deliberately absent — there is no fish and no tea in the store,
   * and inventing a line to fill a table is how a screenshot stops being true.
   */
  { dish: 'Mushroom Sizzler', lines: [['Butter', 0.03], ['Olive Oil', 0.02], ['Garlic', 0.01], ['Cheese (Cheddar)', 0.03], ['Tomato Sauce', 0.05]] },
  { dish: 'Mushroom Stroganoff', lines: [['Whipping Cream', 0.06], ['Butter', 0.03], ['Pasta (Penne)', 0.08], ['Garlic', 0.008], ['Olive Oil', 0.015]] },
  { dish: 'Veg Sizzler', lines: [['Butter', 0.03], ['Olive Oil', 0.02], ['Tomato Sauce', 0.05], ['Cheese (Cheddar)', 0.02], ['Garlic', 0.01]] },
  { dish: 'Pasta in Pink Sauce', lines: [['Pasta (Penne)', 0.12], ['Tomato Sauce', 0.08], ['Whipping Cream', 0.04], ['Cheese (Cheddar)', 0.02], ['Garlic', 0.008]] },
  { dish: 'Fettuccine Alfredo', lines: [['Pasta (Penne)', 0.12], ['Whipping Cream', 0.06], ['Butter', 0.02], ['Cheese (Cheddar)', 0.03], ['Garlic', 0.008]] },
  { dish: 'Chicken Alfredo', lines: [['Pasta (Penne)', 0.12], ['Chicken Breast', 0.12], ['Whipping Cream', 0.06], ['Cheese (Cheddar)', 0.025], ['Garlic', 0.008]] },
  { dish: 'Penne Arrabbiata', lines: [['Pasta (Penne)', 0.12], ['Tomato Sauce', 0.1], ['Olive Oil', 0.02], ['Garlic', 0.01]] },
  { dish: 'Caesar Salad', lines: [['Chicken Breast', 0.08], ['Cheese (Cheddar)', 0.02], ['Olive Oil', 0.02], ['Bread Loaf', 0.1], ['Eggs', 0.04]] },
  { dish: 'Fruit Sundae', lines: [['Ice Cream (Vanilla)', 0.12], ['Orange', 0.08], ['Sugar', 0.02], ['Whipping Cream', 0.03]] },
  { dish: 'Tiramisu', lines: [['Whipping Cream', 0.08], ['Coffee Beans (Arabica)', 0.01], ['Sugar', 0.03], ['Eggs', 0.08], ['All-Purpose Flour', 0.05]] },
  { dish: 'Cheesecake', lines: [['Cheese (Cheddar)', 0.06], ['Sugar', 0.03], ['Eggs', 0.06], ['All-Purpose Flour', 0.04], ['Butter', 0.02]] },
  { dish: 'Garlic Bread', lines: [['Bread Loaf', 0.3], ['Butter', 0.02], ['Garlic', 0.012], ['Cheese (Cheddar)', 0.02]] },
  { dish: 'Omelette', lines: [['Eggs', 0.25], ['Butter', 0.015], ['Cheese (Cheddar)', 0.02]] },
  { dish: 'Espresso', lines: [['Coffee Beans (Arabica)', 0.018]] },
  { dish: 'Americano', lines: [['Coffee Beans (Arabica)', 0.018]] },
  { dish: 'Mocha', lines: [['Coffee Beans (Arabica)', 0.018], ['Whole Milk', 0.18], ['Chocolate Syrup', 0.03]] },
  { dish: 'Flat White', lines: [['Coffee Beans (Arabica)', 0.02], ['Whole Milk', 0.13]] },
  { dish: 'Cold Brew', lines: [['Coffee Beans (Arabica)', 0.025]] },
  { dish: 'Iced Latte', lines: [['Coffee Beans (Arabica)', 0.018], ['Whole Milk', 0.2]] },
  { dish: 'Chocolate Sundae', lines: [['Ice Cream (Vanilla)', 0.12], ['Chocolate Syrup', 0.04], ['Sugar', 0.02]] },
  { dish: 'Butterscotch Sundae', lines: [['Ice Cream (Vanilla)', 0.12], ['Sugar', 0.05], ['Butter', 0.015]] },
  { dish: 'Fresh Orange Juice', lines: [['Orange', 0.35], ['Sugar', 0.01]] },
  { dish: 'Brownie', lines: [['All-Purpose Flour', 0.06], ['Sugar', 0.05], ['Butter', 0.04], ['Eggs', 0.05], ['Chocolate Syrup', 0.02]] },
  { dish: 'Croissant', lines: [['All-Purpose Flour', 0.08], ['Butter', 0.045], ['Sugar', 0.01], ['Whole Milk', 0.03]] },
];

/**
 * What each line counted to, as a fraction of what the day opened with.
 *
 * A fraction of *opening*, not of live stock: patching a closing value sets
 * `Ingredient.currentStock` to it, so measuring against live stock would ratchet
 * the tenant a little lower every time this ran. Opening does not move.
 *
 * Every ingredient is listed, and that is the point — the register renders a
 * standing "Fill in all closing stock values before submitting" banner until
 * the last box has a number in it, so a partly-filled sheet photographs as a
 * job abandoned halfway. Anything not named here counts clean at 1.
 */
const DEFAULT_KEPT = 1;
const COUNTED = {
  'Whole Milk': 0.85,
  'Whipping Cream': 0.5,
  'Oat Milk': 0.92,
  'Cheese (Cheddar)': 0.94,
  'Ice Cream (Vanilla)': 0.8,
  'Coffee Beans (Arabica)': 0.96,
  'All-Purpose Flour': 0.93,
  'Pasta (Penne)': 0.9,
  Avocado: 0.5,
  Eggs: 0.75,
};

/**
 * Login answers with an httpOnly `rb_auth` cookie and no token in the body, so
 * this keeps a one-entry cookie jar rather than reading a bearer out of the
 * response. Same thing the browser does, which is the point — a seeder that
 * authenticated some other way would be exercising a path no user takes.
 */
let cookie = '';

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  for (const c of setCookie) {
    if (c.startsWith('rb_auth=')) cookie = c.split(';')[0];
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// `email` accepts an email or a phone — the login form calls the field
// "identity", the API still calls it "email".
await api('POST', '/auth/login', {
  email: CAPTURE_ENV.CAPTURE_OWNER_EMAIL,
  password: CAPTURE_ENV.CAPTURE_OWNER_PASSWORD,
});
if (!cookie) throw new Error('login set no rb_auth cookie — check CAPTURE_OWNER_* in .env.capture');

const rid = CAPTURE_ENV.CAPTURE_RESTAURANT_ID;
const [items, ingredients] = await Promise.all([
  api('GET', `/restaurants/${rid}/menu/items`),
  api('GET', `/restaurants/${rid}/inventory/ingredients`),
]);

const itemByName = new Map(items.map((m) => [m.name, m]));
const ingByName = new Map(ingredients.map((i) => [i.name, i]));

for (const { dish, lines } of RECIPES) {
  const item = itemByName.get(dish);
  if (!item) {
    console.warn(`skipped "${dish}" — not on this tenant's menu`);
    continue;
  }
  const ingredientLines = [];
  for (const [name, quantity] of lines) {
    const ing = ingByName.get(name);
    if (!ing) {
      console.warn(`  skipped ingredient "${name}" — not in this tenant's store`);
      continue;
    }
    // No `unit` on the line: an omitted unit means "the ingredient's own", so
    // the stored quantity and the unit the card prints beside it agree.
    ingredientLines.push({ ingredientId: ing._id, quantity });
  }
  const saved = await api('POST', `/restaurants/${rid}/inventory/recipes`, {
    menuItemId: item._id,
    yield: 1,
    ingredients: ingredientLines,
  });
  const margin = Math.round(((item.price - saved.calculatedCost) / item.price) * 100);
  console.log(`${dish.padEnd(20)} costs ₹${saved.calculatedCost.toFixed(2)} against ₹${item.price} — ${margin}% margin`);
}

/* ── The register, counted ─────────────────────────────────────────────── */

/**
 * The date the register actually opens on, which is a UTC day, not an IST one:
 * `DailyStockTab.todayISO()` is `new Date().toISOString().slice(0,10)`. Between
 * midnight and 05:30 IST that is yesterday, so a kitchen closing at 1am counts
 * into the previous day's sheet. Real bug, worth fixing in the product — here
 * it only decides which date this script has to fill for the frame to line up,
 * and matching the client is what keeps them in step either way.
 */
const date = new Date().toISOString().slice(0, 10);

// GET creates the day's register if it does not exist, and it is the only place
// `openingStock` can be read from — the ingredient document holds live stock,
// which is a different number once anything has been sold.
const register = await api('GET', `/restaurants/${rid}/inventory/daily-stock/${date}`);

const entries = (register.entries || []).map((e) => {
  const id = String(e.ingredientId?._id || e.ingredientId);
  const name = ingredients.find((i) => String(i._id) === id)?.name;
  const kept = COUNTED[name] ?? DEFAULT_KEPT;
  const opening = Number(e.openingStock) || 0;
  // Two decimals, because a counted litre of milk is not a round number and a
  // register of round numbers reads as typed rather than counted.
  return { ingredientId: id, closingStock: Math.round(opening * kept * 100) / 100 };
});

await api('PATCH', `/restaurants/${rid}/inventory/daily-stock/${date}`, { entries });
console.log(`\ncounted all ${entries.length} lines into the register for ${date}`);
