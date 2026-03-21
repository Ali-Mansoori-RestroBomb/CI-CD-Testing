/**
 * India pin-code geocoding from bundled dataset.
 * Accuracy: ~1-3 km (pin code center). Good for radius checks with tolerance.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let pincodeMap = null;

function loadPincodeData() {
  if (pincodeMap) return pincodeMap;
  const dataPath = join(__dirname, '../data/india-pincodes.json');
  const raw = readFileSync(dataPath, 'utf8');
  const data = JSON.parse(raw);
  pincodeMap = new Map(Object.entries(data));
  return pincodeMap;
}

/**
 * @param {string} pinCode - 6-digit Indian pin code
 * @returns {{ lat: number, lng: number, area: string } | null}
 */
export function geocodePinCode(pinCode) {
  if (!pinCode || String(pinCode).length !== 6) return null;
  const map = loadPincodeData();
  const entry = map.get(String(pinCode).trim());
  if (!entry) return null;
  return { lat: entry.lat, lng: entry.lng, area: entry.area || '' };
}
