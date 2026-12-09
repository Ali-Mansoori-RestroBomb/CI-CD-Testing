import Restaurant from '../models/Restaurant.js';

// Live weather via Open-Meteo (free, no API key). Never throws — weather is a
// nice-to-have signal, so every failure resolves to null and callers degrade.

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const RAIN_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99];

/** temp/precip/code → craving band. */
export function bandFor({ tempMax, precipProb, code }) {
  if ((precipProb ?? 0) >= 60 || RAIN_CODES.includes(code)) return 'rain';
  if (tempMax != null && tempMax >= 32) return 'hot';
  if (tempMax != null && tempMax < 15) return 'cold';
  return 'pleasant';
}

const CRAVINGS = {
  hot: ['cold coffee', 'shake', 'lassi', 'ice cream', 'juice', 'cold', 'soda'],
  rain: ['pakora', 'chai', 'maggi', 'soup', 'samosa', 'bhaji', 'hot', 'coffee'],
  cold: ['soup', 'gravy', 'hot chocolate', 'coffee', 'tea', 'paratha'],
  pleasant: ['special', 'bestseller', 'combo'],
};
/** Craving/category hints for a weather band, matched against a menu downstream. */
export function cravingCategoriesFor(band) {
  return CRAVINGS[band] || CRAVINGS.pleasant;
}

/** { lat, lng } from stored coords, cached geo, or Open-Meteo geocoding; else null. */
export async function resolveGeo(restaurant, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const coords = restaurant.location?.coordinates;
  if (Array.isArray(coords) && coords.length === 2 && (coords[0] || coords[1])) {
    return { lat: coords[1], lng: coords[0] };
  }
  const cached = restaurant.settings?.marketing?.geo;
  if (cached?.lat != null && cached?.lng != null) return { lat: cached.lat, lng: cached.lng };
  const q = restaurant.city || restaurant.pincode;
  if (!q) return null;
  try {
    const r = await fetchFn(`${GEO_URL}?name=${encodeURIComponent(q)}&count=1&country=IN`);
    const j = await r.json();
    const hit = j?.results?.[0];
    if (!hit || hit.latitude == null) return null;
    const geo = { lat: hit.latitude, lng: hit.longitude };
    Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { 'settings.marketing.geo': { ...geo, resolvedAt: new Date() } } },
    ).catch(() => {});
    return geo;
  } catch {
    return null;
  }
}

/** Today's forecast + band for the restaurant, or null. */
export async function getTodayWeather(restaurant, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  try {
    const geo = await resolveGeo(restaurant, deps);
    if (!geo) return null;
    const url = `${FORECAST_URL}?latitude=${geo.lat}&longitude=${geo.lng}`
      + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code'
      + '&timezone=auto&forecast_days=1';
    const r = await fetchFn(url);
    const j = await r.json();
    const d = j?.daily;
    if (!d) return null;
    const tempMax = d.temperature_2m_max?.[0];
    const tempMin = d.temperature_2m_min?.[0];
    const precipProb = d.precipitation_probability_max?.[0] ?? 0;
    const code = d.weather_code?.[0] ?? 0;
    return { tempMax, tempMin, precipProb, code, band: bandFor({ tempMax, precipProb, code }) };
  } catch {
    return null;
  }
}
