/**
 * What's happening in the restaurant right now.
 *
 * A generic "Welcome back" belongs to any SaaS. Staff signing in at 7am are
 * starting prep; at 8pm they are mid-dinner rush. Naming the shift they are
 * walking into costs nothing and makes the screen belong to this product.
 *
 * Pure and exported so it can be tested without rendering the page.
 *
 * @param {Date} now
 * @returns {{ key: string, greeting: string, line: string }}
 */
export function serviceMoment(now = new Date()) {
  const h = now.getHours();
  if (h >= 5 && h < 11) {
    return { key: 'prep', greeting: 'Good morning', line: 'Prep is on. Stock counts, then doors.' };
  }
  if (h >= 11 && h < 16) {
    return { key: 'lunch', greeting: 'Good afternoon', line: 'Lunch service — the floor is yours.' };
  }
  if (h >= 16 && h < 19) {
    return { key: 'turnover', greeting: 'Good evening', line: 'Between services. Reset and restock.' };
  }
  if (h >= 19 && h < 23) {
    return { key: 'dinner', greeting: 'Good evening', line: 'Dinner service — busiest hours ahead.' };
  }
  return { key: 'late', greeting: 'Still up', line: 'Late night. Close the drawer when you are done.' };
}
