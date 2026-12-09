/**
 * "Table 4 ka total kitna hua?" / "table 4 pe kya order hai?" / off the POS, "total kitna hua?"
 *
 * #267 (improve 3): these used to come back as "Ye Fast POS pe dikhta hai — table kholiye",
 * because the only total Chotu knew was the cart on the screen. The numbers live on the
 * table's open session, so the answer is read from there and spoken directly.
 *
 * Pure shaping here; the Mongo reads are injected (tableTab.instance.js), so the wording
 * is testable without a database.
 */

const TABLE_NUMBER_WORDS = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, che: 6, chhe: 6, cheh: 6,
  saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12,
};
const TABLE_RX = new RegExp(
  `\\btable\\s*(?:number\\s*|no\\s*)?(\\d{1,3}|${Object.keys(TABLE_NUMBER_WORDS).join('|')})\\b(.*)$`,
);
// "kahan hai / kab tak / ready hua" is the kitchen-status question (orderStatusAnswer.js).
const STATUS_WORDS = /\b(kahan|kaha|kab|status|ready|time|der|minute|minutes)\b/;
const TOTAL_WORDS = /\b(total|bill|amount|kitne ka|paisa|paise|hisaab|hisab)\b/;
const ORDER_WORDS = /\b(order|kya kya|mein kya|me kya|pe kya|par kya|items?)\b/;
const READ_CUE = /\b(kitna|kitne|kitni|kya|batao|bataiye|bata|bolo|dikhao|padho|sunao|how much|what)\b/;
// Taking or acting on an order, not reading it: "table 4 ka order le", "table 4 ka bill nikaalo".
const ACT_WORDS = /\b(le|lo|lena|leni|lelo|lijiye|lagao|laga|punch|chalu|khol|kholo|print|nikaal|nikal|nikalo|nikaalo|settle|chhaap|add)\b/;

function normalizeSpeech(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * A question about one table's bill or what is on it. Null for anything else — in
 * particular the order-taking command ("table 4 ka order le") and the kitchen-status
 * question ("table 4 ka order kahan hai"), which have their own routes.
 *
 * @returns {null | { tableNumber: number, want: 'total'|'order' }}
 */
export function parseTableReadQuery(transcript) {
  const text = normalizeSpeech(transcript);
  const m = TABLE_RX.exec(text);
  if (!m) return null;
  const tableNumber = /^\d+$/.test(m[1]) ? Number(m[1]) : TABLE_NUMBER_WORDS[m[1]];
  const rest = m[2] || '';
  if (!tableNumber || !READ_CUE.test(rest) || ACT_WORDS.test(rest)) return null;
  if (TOTAL_WORDS.test(rest)) return { tableNumber, want: 'total' };
  if (STATUS_WORDS.test(rest)) return null;
  if (ORDER_WORDS.test(rest)) return { tableNumber, want: 'order' };
  return null;
}

const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

// Statuses that are not on anyone's bill.
export const DEAD_ORDER_STATUSES = ['cancelled', 'rejected', 'pending_approval', 'payment_pending'];

/** Sum quantities per dish name across rounds, voided lines dropped, in first-seen order. */
export function tabLines(orders = []) {
  const byName = new Map();
  for (const o of orders) {
    for (const it of o?.items || []) {
      if (!it || it.voided) continue;
      const name = String(it.name || '').trim();
      const qty = Number(it.quantity) || 0;
      if (!name || qty <= 0) continue;
      byName.set(name, (byName.get(name) || 0) + qty);
    }
  }
  return [...byName].map(([name, qty]) => ({ name, qty }));
}

export function tabTotal(orders = []) {
  return orders.reduce((sum, o) => sum + (Number(o?.total ?? o?.subtotal) || 0), 0);
}

function joinHinglish(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} aur ${parts[parts.length - 1]}`;
}

const MAX_SPOKEN_LINES = 6;

/**
 * @param {{ tableNumber: number, open: boolean, orders: object[] }} tab
 * @param {'total'|'order'} want
 */
export function describeTab({ tableNumber, open, orders = [] }, want = 'total') {
  if (!open) return `Table ${tableNumber} abhi khali hai, koi order nahi chal raha.`;
  const lines = tabLines(orders);
  const total = tabTotal(orders);
  if (!lines.length) return `Table ${tableNumber} khula hai, abhi kuch order nahi hua.`;
  if (want === 'total') return `Table ${tableNumber} ka bill ${rupees(total)} hai.`;
  const spoken = lines.slice(0, MAX_SPOKEN_LINES).map((l) => `${l.qty} ${l.name}`);
  const more = lines.length > MAX_SPOKEN_LINES ? ` aur ${lines.length - MAX_SPOKEN_LINES} aur item` : '';
  return `Table ${tableNumber} pe ${joinHinglish(spoken)}${more} hai. Total ${rupees(total)}.`;
}

/** @param {{ tables: Array<{ tableNumber: number, total: number }> }} floor */
export function describeFloor({ tables = [] }) {
  if (!tables.length) return 'Abhi koi table chalu nahi hai.';
  const running = tables.reduce((s, t) => s + (Number(t.total) || 0), 0);
  const count = tables.length === 1 ? '1 table chal raha hai' : `${tables.length} table chal rahe hain`;
  const top = [...tables].sort((a, b) => (b.total || 0) - (a.total || 0)).slice(0, 3)
    .map((t) => `table ${t.tableNumber} ${rupees(t.total)}`);
  return `Abhi ${count}, running bill ${rupees(running)}. ${joinHinglish(top)}. Kisi table ka detail chahiye to table number boliye.`;
}

/**
 * @param {{ loadTab: (rid, tableNumber) => Promise<{ found: boolean, open: boolean, orders: object[] }>,
 *           loadFloor: (rid) => Promise<Array<{ tableNumber: number, total: number }>> }} deps
 */
export function makeTableTab({ loadTab, loadFloor }) {
  async function forTable(restaurantId, tableNumber, want = 'total') {
    const tab = await loadTab(restaurantId, tableNumber);
    if (!tab?.found) return `Table ${tableNumber} nahi mila.`;
    return describeTab({ tableNumber, open: tab.open, orders: tab.orders }, want);
  }

  async function floor(restaurantId) {
    const tables = await loadFloor(restaurantId);
    return describeFloor({ tables: tables || [] });
  }

  return { forTable, floor };
}
