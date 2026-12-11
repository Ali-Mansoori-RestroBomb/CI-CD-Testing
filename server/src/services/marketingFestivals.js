// Curated major India festivals + a coarse season helper. Data-only, no API.
// Dates are approximate (good enough for content planning); extend yearly.

const FESTIVALS = {
  2026: [
    { name: 'Makar Sankranti', date: '2026-01-14' },
    { name: 'Republic Day', date: '2026-01-26' },
    { name: 'Maha Shivratri', date: '2026-02-15' },
    { name: 'Holi', date: '2026-03-04' },
    { name: 'Eid al-Fitr', date: '2026-03-20' },
    { name: 'Gudi Padwa / Ugadi', date: '2026-03-19' },
    { name: 'Ram Navami', date: '2026-03-26' },
    { name: 'Baisakhi', date: '2026-04-14' },
    { name: 'Akshaya Tritiya', date: '2026-04-19' },
    { name: 'Eid al-Adha', date: '2026-05-27' },
    { name: 'Guru Purnima', date: '2026-07-29' },
    { name: 'Independence Day', date: '2026-08-15' },
    { name: 'Onam', date: '2026-08-26' },
    { name: 'Raksha Bandhan', date: '2026-08-28' },
    { name: 'Janmashtami', date: '2026-09-04' },
    { name: 'Ganesh Chaturthi', date: '2026-09-14' },
    { name: 'Navratri (start)', date: '2026-10-11' },
    { name: 'Dussehra', date: '2026-10-20' },
    { name: 'Karva Chauth', date: '2026-10-29' },
    { name: 'Dhanteras', date: '2026-11-06' },
    { name: 'Diwali', date: '2026-11-08' },
    { name: 'Bhai Dooj', date: '2026-11-10' },
    { name: "Children's Day", date: '2026-11-14' },
    { name: 'Christmas', date: '2026-12-25' },
    { name: "New Year's Eve", date: '2026-12-31' },
  ],
  2027: [
    { name: 'Makar Sankranti', date: '2027-01-14' },
    { name: 'Republic Day', date: '2027-01-26' },
    { name: 'Holi', date: '2027-03-22' },
    { name: 'Independence Day', date: '2027-08-15' },
    { name: 'Diwali', date: '2027-10-29' },
    { name: 'Christmas', date: '2027-12-25' },
  ],
};

/** Festivals whose date falls inside the given 'YYYY-MM'. */
export function festivalsInMonth(yyyyMm) {
  const year = Number(String(yyyyMm).slice(0, 4));
  return (FESTIVALS[year] || []).filter((f) => f.date.slice(0, 7) === yyyyMm);
}

/** The festival exactly on 'YYYY-MM-DD', or null. */
export function festivalOn(dateStr) {
  const year = Number(String(dateStr).slice(0, 4));
  return (FESTIVALS[year] || []).find((f) => f.date === dateStr) || null;
}

/** Coarse Indian season for a 'YYYY-MM-DD' (or 'YYYY-MM'). */
export function seasonFor(dateStr) {
  const m = Number(String(dateStr).slice(5, 7));
  if (m >= 3 && m <= 5) return 'summer';
  if (m >= 6 && m <= 9) return 'monsoon';
  if (m === 12 || m <= 2) return 'winter';
  return 'pleasant'; // Oct–Nov
}
