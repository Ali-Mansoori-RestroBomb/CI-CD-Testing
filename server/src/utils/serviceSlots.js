/** Parse "HH:mm" to minutes from midnight (0-1439). Returns null if invalid. */
export function parseTimeToMinutes(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
  const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
  return h * 60 + min;
}

/** Get current time in restaurant timezone as minutes from midnight. */
export function getCurrentMinutesInTz(timezone = 'Asia/Kolkata') {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hour = parseInt(parts.find((p) => p.type === 'hour').value, 10);
  const minute = parseInt(parts.find((p) => p.type === 'minute').value, 10);
  return hour * 60 + minute;
}

/** Returns array of slot ids currently active. Empty if no slots or none match. */
export function getCurrentSlotIds(restaurant) {
  const slots = restaurant?.settings?.serviceSlots;
  if (!Array.isArray(slots) || slots.length === 0) return [];
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const current = getCurrentMinutesInTz(tz);
  const active = [];
  for (const slot of slots) {
    const start = parseTimeToMinutes(slot.startTime);
    const end = parseTimeToMinutes(slot.endTime);
    if (start == null || end == null) continue;
    const inRange =
      start <= end ? current >= start && current < end : current >= start || current < end;
    if (inRange) active.push(slot.id);
  }
  return active;
}

export function isItemAvailableInSlot(item, slotId) {
  const ids = item.availableInSlots;
  if (!ids || !Array.isArray(ids) || ids.length === 0) return true;
  return ids.includes(slotId);
}
