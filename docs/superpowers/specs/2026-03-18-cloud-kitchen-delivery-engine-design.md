# Cloud Kitchen Delivery Engine — Design Spec

## Overview

Overhaul the cloud kitchen delivery experience in RestroBomb. Customers order via PWA, the system validates deliverability (radius or pin-code based), calculates accurate ETA including delivery leg, and the owner assigns riders manually. The architecture is phased (ship fast, get smarter) and pluggable (swap in Google Maps later without rewiring).

**Scope:** Direct PWA orders only. No Swiggy/Zomato integration. Manual rider assignment. No auto-assignment.

---

## Phased Rollout

| Phase | What ships | Depends on |
|-------|-----------|------------|
| **Phase 1** | Data model, geolocation flow, radius/pin-code validation, configurable delivery buffer ETA, QR for packaging | Nothing |
| **Phase 2** | Distance-based ETA (Haversine), pluggable distance service interface | Phase 1 coords |
| **Phase 3** | Historical delivery time learning, distance-bucket averaging | Phase 2 + 20+ deliveries |

---

## 1. Data Model Changes

### 1.1 Restaurant Model — New/Modified Fields

```js
// GeoJSON location (for radius mode)
// REQUIRED: RestaurantSchema.index({ location: '2dsphere' })
// Enables MongoDB geospatial queries ($geoNear, $geoWithin) for radius validation and distance calculation.
location: {
  type: { type: String, enum: ['Point'], default: 'Point' },
  coordinates: [Number]  // [longitude, latitude]
},

settings: {
  // Existing (unchanged)
  deliveryEnabled: Boolean,       // auto-true for cloud kitchens
  deliveryCharge: Number,         // base/default delivery charge (₹)
  deliveryRadius: Number,         // km, default 5
  minOrderValue: Number,          // minimum subtotal for delivery

  // New — delivery area mode
  deliveryAreaMode: {
    type: String,
    enum: ['radius', 'pincode'],
    default: 'radius'
  },

  // New — pin-code mode
  serviceablePinCodes: [{
    pinCode: String,              // e.g., "560001"
    deliveryCharge: Number,       // per-pin override, null = use default
    label: String                 // optional: "Koramangala"
  }],

  // New — radius mode: outside-radius policy
  outsideRadiusPolicy: {
    type: String,
    enum: ['block', 'surcharge'],
    default: 'block'
  },
  outsideRadiusSurcharge: Number,   // extra ₹ when policy = 'surcharge'
  outsideRadiusMaxKm: Number,      // hard cap even for surcharge (e.g., 10 km)

  // New — ETA
  deliveryBufferMinutes: {
    type: Number,
    default: 20                   // Phase 1: flat buffer added to prep ETA
  },
  minutesPerKm: {
    type: Number,
    default: 4                    // Phase 2: ~15 km/h Indian city avg
  },

  // New — pluggable distance provider
  distanceProvider: {
    type: String,
    enum: ['mongodb', 'haversine', 'google'],
    default: 'mongodb'           // MongoDB $geoNear (indexed, accurate). Haversine = fallback. Google = future.
  }
}
```

### 1.2 Order Model — New Delivery Fields

```js
delivery: {
  // Existing
  address: String,
  landmark: String,
  phone: String,
  riderId: ObjectId,
  riderName: String,

  // New — location data
  pinCode: String,                  // always present (mandatory on PWA)
  customerCoords: [Number],         // [lng, lat] — present if GPS used
  locationSource: {
    type: String,
    enum: ['gps', 'pincode']        // how we got the coordinates
  },
  distanceKm: Number,              // calculated at order time

  // New — ETA tracking
  deliveryBufferMinutes: Number,    // snapshot of buffer used
  estimatedDeliveryMinutes: Number, // total ETA shown to customer
  pickedUpAt: Date,                 // status → 'out_for_delivery'
  deliveredAt: Date,                // status → 'delivered'
  actualDeliveryMinutes: Number     // calculated: deliveredAt - pickedUpAt
}
```

**Top-level `deliveryCharge` on Order:** The existing `Order.deliveryCharge` field (top-level, not inside `delivery`) stores the **total delivery fee** charged to the customer (base + surcharge). No separate surcharge field — the breakdown is visible in the `check-delivery` response before checkout, but the order record stores the final total. This keeps invoicing simple.

**Schema validation:** New enum fields like `locationSource` should have Mongoose-level `enum` validation. Other new fields (`pinCode`, `distanceKm`, etc.) are validated in controller code since they are only relevant for delivery orders.

No new models required.

---

## 2. Geolocation & Address Flow (Customer PWA)

### 2.1 Address-First Design

The customer always provides their delivery address manually. GPS is an optional assist, not the primary input. This handles all use cases: ordering from office to home, ordering for someone else, ordering in advance.

**Delivery form fields:**
1. **Saved addresses dropdown** — if returning customer, show previously used addresses (max 3). One tap to reuse.
2. **Address** (text, required)
3. **Landmark** (text, optional)
4. **Pin code** (required) — geocoding anchor for radius validation
5. **Phone** (required)
6. **"Use my current location" button** (optional) — secondary action, not default
   - On tap: `navigator.geolocation.getCurrentPosition`
   - Success: store precise lat/lng as `customerCoords`, set `locationSource = 'gps'`. Pin code is NOT auto-filled from GPS (reverse geocoding lat/lng → pin code would require an external API or spatial index we don't have). Customer still enters pin code manually. The GPS coords are used only for more accurate distance calculation in radius mode.
   - Failure: no-op, pin code input stays manual

### 2.2 Saved Addresses

- Stored in `localStorage` under key `tableos_addresses_{restaurantId}`
- Structure: `[{ address, landmark, pinCode, phone, coords?, label? }]`
- Max 3 addresses per restaurant. On 4th save, oldest (LRU) address is evicted automatically.
- "Save this address" checkbox on delivery form
- On repeat visit, show saved addresses as selectable cards above the form

### 2.3 Pin-Code Geocoding

Server-side geocoding of Indian pin codes using a bundled dataset:

- **Source:** India Post pin-code data (~30k entries, ~2MB JSON/CSV)
- **File:** `server/src/data/india-pincodes.json` — `{ "560001": { lat: 12.97, lng: 77.59, area: "Koramangala" }, ... }`
- **Service:** `server/src/services/pincode.service.js`
  - `geocodePinCode(pinCode)` → `{ lat, lng, area } | null`
  - Loaded into memory on server start (fast lookups)
- **Accuracy:** ~1-3 km (pin code center). Good enough for radius checks with tolerance buffer.
- **Cluster mode note:** Dataset is loaded per worker process. At ~2MB × 4 workers = ~8MB total. Acceptable. Use a `Map` for O(1) lookups.

---

## 3. Delivery Area Validation

### 3.1 Dual Mode — Restaurant Chooses

Restaurant selects `deliveryAreaMode` in settings: **radius** or **pincode**.

### 3.2 Radius Mode

```
// distance obtained via distance.service.js (MongoDB $geoNear by default, Haversine fallback)
distance = (await getDistanceAndTime(restaurantId, restaurantCoords, customerCoords, provider)).distanceKm

if distance <= deliveryRadius:
    → ACCEPT, charge = deliveryCharge

if distance > deliveryRadius:
    if outsideRadiusPolicy === 'block':
        if locationSource === 'pincode' AND distance <= deliveryRadius + 1.5:
            → ACCEPT (pin-code imprecision tolerance buffer)
        else:
            → REJECT "We don't deliver to your area"

    if outsideRadiusPolicy === 'surcharge':
        effectiveDistance = (locationSource === 'pincode') ? distance - 1.5 : distance
        if effectiveDistance <= deliveryRadius:
            → ACCEPT, charge = deliveryCharge (within radius after pin-code tolerance)
        else if distance <= outsideRadiusMaxKm:
            → ACCEPT, charge = deliveryCharge + outsideRadiusSurcharge
        else:
            → REJECT "Too far, even with extra charge"
```

**Pin-code imprecision buffer:** When location source is pin code (not GPS), we allow a 1.5 km tolerance beyond the radius. This accounts for the customer being at the edge of their pin code area.

### 3.3 Pin-Code Mode

```
match = serviceablePinCodes.find(p => p.pinCode === customerPinCode)

if match:
    → ACCEPT, charge = match.deliveryCharge ?? settings.deliveryCharge

if no match:
    → REJECT "We don't deliver to pin code {pinCode}"
```

No distance calculation needed. Simple list lookup.

### 3.4 Pre-Checkout Deliverability Check

New public endpoint called before the customer places the order:

```
POST /api/v1/public/check-delivery/:restaurantId
Body: { pinCode: "560001", lat?: 12.97, lng?: 77.59 }

Response:
{
  deliverable: true,
  deliveryCharge: 40,
  surcharge: 20,           // 0 if within radius or pin-code mode
  totalDeliveryFee: 60,
  estimatedMinutes: 35,    // prep ETA + delivery buffer
  message: null             // or "Outside delivery area" if not deliverable
}
```

Called when customer enters a complete 6-digit pin code (debounce: trigger only when all 6 digits entered, not on every keystroke) or taps "Use current location". Updates the delivery fee display in real time before checkout.

---

## 4. Progressive ETA

### 4.1 Phase 1 — Configurable Buffer

```
totalETA = calculateETA(restaurantId, orderItems)   // existing prep ETA
         + restaurant.settings.deliveryBufferMinutes  // new, default 20
```

**Integration point:** The buffer addition happens in `order.controller.js` `createOrder`, right after the existing `calculateETA()` call (currently ~line 390). The result is stored as `order.estimatedTime` (existing field) and also as `delivery.estimatedDeliveryMinutes` (new snapshot). `calculateETA()` itself is NOT modified — the delivery buffer is added in the controller.

Owner controls `deliveryBufferMinutes` in dashboard settings. Simple and predictable.

### 4.2 Phase 2 — Distance-Based Estimate

Replaces flat buffer with distance-aware calculation when coordinates are available:

```
deliveryMinutes = distanceKm * minutesPerKm    // default 4 min/km
totalETA = prepETA + deliveryMinutes
```

Fallback: if no coordinates (shouldn't happen, but defensive), use `deliveryBufferMinutes`.

### 4.3 Phase 3 — Historical Learning

After 20+ completed deliveries with `pickedUpAt` and `deliveredAt` timestamps:

```
actualDeliveryMinutes = deliveredAt - pickedUpAt   // per order
rollingAvg = average of last 50 deliveries

// Optional: segment by distance buckets
buckets: 0-3km, 3-6km, 6-10km
bucketAvg = average for the relevant bucket (min 10 data points)

deliveryMinutes = 0.7 * (bucketAvg || rollingAvg) + 0.3 * distanceEstimate
```

Cold start: falls back to Phase 2 → Phase 1.

### 4.4 Pluggable Distance Service

```js
// server/src/services/distance.service.js

export async function getDistanceAndTime(restaurantId, restaurantCoords, customerCoords, provider = 'mongodb') {
  switch (provider) {
    case 'mongodb':
      return mongoGeoProvider(restaurantId, customerCoords);
    case 'google':
      return googleMapsProvider(restaurantCoords, customerCoords);
    case 'haversine':
    default:
      return haversineProvider(restaurantCoords, customerCoords);
  }
  // All providers return: { distanceKm, estimatedMinutes, provider }
}

// mongoGeoProvider — default, uses $geoNear aggregation (indexed, accurate, free)
//   Single query returns exact spherical distance in meters → convert to km
//   Requires 2dsphere index on Restaurant.location
//
// haversineProvider — fallback for unit tests or missing coords
//
// googleMapsProvider — future: real driving time with traffic
//   Enable by: set GOOGLE_MAPS_API_KEY in .env + restaurant.settings.distanceProvider = 'google'
```

**MongoDB $geoNear provider implementation:**
```js
async function mongoGeoProvider(restaurantId, customerCoords) {
  const [result] = await Restaurant.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: customerCoords }, // [lng, lat]
        distanceField: 'distanceMeters',
        query: { _id: restaurantId },
        spherical: true
      }
    }
  ]);
  const distanceKm = result.distanceMeters / 1000;
  return { distanceKm, estimatedMinutes: null, provider: 'mongodb' };
  // estimatedMinutes calculated by caller using minutesPerKm
}
```

This also unlocks a future **restaurant discovery** feature:
```js
// "What cloud kitchens deliver near me?" — future marketplace endpoint
const nearby = await Restaurant.find({
  segment: 'cloud_kitchen',
  'settings.deliveryEnabled': true,
  location: { $near: { $geometry: { type: 'Point', coordinates: customerCoords }, $maxDistance: 10000 } }
});
```

Swap providers without touching any calling code.

---

## 5. Rider Assignment & Delivery Tracking

### 5.1 Manual Assignment (unchanged)

Owner/staff assigns rider from dashboard. Existing flow stays as-is:
- `PATCH /api/v1/restaurants/:id/orders/:orderId/assign-rider`
- Sets `delivery.riderId`, `delivery.riderName`
- Changes status to `out_for_delivery`
- Sets `delivery.pickedUpAt = new Date()` (NEW — for Phase 3 learning)

### 5.2 Delivery Completion

When rider marks `delivered` in fleet-pwa:
- Sets `delivery.deliveredAt = new Date()` (NEW)
- Calculates `delivery.actualDeliveryMinutes` (NEW)
- Status → `delivered`

### 5.3 No changes to Fleet PWA

Rider app works as-is. The new timestamps are set server-side, transparent to the rider.

---

## 6. Cloud Kitchen Discovery — QR + Link

### 6.1 What Exists

- Shareable delivery link: `/r/:restaurantId/delivery`

### 6.2 What We Add

**New endpoint:**
```
GET /api/v1/restaurants/:id/delivery-qr?size=medium
```
- Returns QR code PNG for the restaurant's delivery link
- Sizes: `small` (200px, stickers), `medium` (400px, flyers), `large` (800px, posters)
- Add new `generateDeliveryQRPng(restaurantId, deliveryUrl, size)` function in `qr.service.js` (existing service is table-focused; new function is cleaner than overloading existing ones)

**Dashboard UI:**
- Cloud Kitchen Settings section (or Delivery Settings for non-cloud-kitchens with delivery enabled)
- "Your ordering link" — display URL + copy button
- "Download QR Code" — size selector + download button
- Optional: restaurant logo overlay on QR (future nice-to-have)

---

## 7. Dashboard Settings UI

### 7.1 Delivery Area Settings (Owner Dashboard)

**Mode toggle:** "How do you define your delivery area?" → Radius / Pin Codes

**Radius mode panel:**
- Delivery radius (km): number input
- Outside radius policy: radio — "Block orders" / "Accept with surcharge"
- If surcharge: surcharge amount (₹) + max extended radius (km)

**Pin-code mode panel:**
- Add pin codes: text input (single or comma-separated bulk paste)
- Table: Pin Code | Area Name | Delivery Charge (₹) | Actions (edit/remove)
- "Use default charge" toggle per row (uses `settings.deliveryCharge` when on)

### 7.2 Delivery ETA Settings

- Delivery buffer (minutes): number input, default 20
- Speed estimate (min/km): number input, default 4 — shown only in Phase 2
- Explanatory text: "This is added to kitchen prep time for the customer's estimated delivery time"

### 7.3 Restaurant Location (Onboarding + Settings)

- "Set your restaurant location" — "Use my current location" button (owner should be at the restaurant when setting this)
- Fallback: enter address + pin code, geocoded via pin-code dataset. Note: pin-code geocoding gives ~1-3 km precision which is acceptable for radius mode (the radius itself is 5+ km, so 1-3 km error is within tolerance). For better precision, owner should use the GPS button while physically at the kitchen.
- Shows: "Location set: [area name from pin code]" with a "Change" link
- Onboarding prompt text: "For accurate delivery radius, please set this while you're at your kitchen location"

---

## 8. API Changes Summary

### New Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/v1/public/check-delivery/:restaurantId` | None | Pre-checkout deliverability + fee check |
| GET | `/api/v1/public/geocode-pincode/:pincode` | None | Pin-code → lat/lng (for PWA if needed) |
| GET | `/api/v1/restaurants/:id/delivery-qr` | Owner | Download QR code PNG |

### Modified Endpoints

| Method | Path | Controller Function | Changes |
|--------|------|---------------------|---------|
| POST | `/api/v1/orders` | `createOrder` in `order.controller.js` | Add radius/pincode validation, distance calculation, delivery buffer ETA. Replace flat `deliveryCharge` lookup (~line 379) with shared validation logic (same function used by `check-delivery` endpoint to avoid drift). |
| PATCH | `/api/v1/restaurants/:id/orders/:orderId/assign-rider` | `assignRider` in `order.controller.js` | Set `delivery.pickedUpAt = new Date()`. Requires Order schema to have `pickedUpAt` field added first. |
| PATCH | rider delivery route | `markDelivered` in `riderDelivery.controller.js` | Set `delivery.deliveredAt = new Date()`, calculate `delivery.actualDeliveryMinutes = (deliveredAt - pickedUpAt) / 60000`. Requires Order schema to have `deliveredAt` and `actualDeliveryMinutes` fields added first. |
| PATCH | `/api/v1/restaurants/me` | `patchMe` in `restaurant.controller.js` | Accept new delivery area settings fields. Note: settings are shallow-merged, so `serviceablePinCodes` array replaces entirely on update (desired behavior). |

**Implementation sequence:** Schema changes (Restaurant + Order models) must land BEFORE controller modifications.

### New Services

| File | Purpose |
|------|---------|
| `server/src/services/distance.service.js` | Pluggable distance/time calculation (Haversine now, Google later) |
| `server/src/services/pincode.service.js` | India pin-code geocoding from bundled dataset |
| `server/src/data/india-pincodes.json` | Bundled India Post pin-code → lat/lng dataset |

---

## 9. Customer PWA Changes Summary

| Component/File | Changes |
|----------------|---------|
| `DeliverySection.jsx` | Pin code field (required), phone field (required — currently managed in CustomerSessionLayout state but not rendered in DeliverySection; must be surfaced here), "Use current location" button, saved address selector |
| `CustomerSessionLayout.jsx` | Call `check-delivery` endpoint on pin code entry, show fee + deliverability |
| `orderStorage.js` | Add saved address helpers (`getAddresses`, `saveAddress`, max 3) |
| Checkout flow | Display delivery fee breakdown (base + surcharge if applicable) |

---

## 10. What's Explicitly Out of Scope

- Swiggy/Zomato order integration (source field exists, integration is future)
- Auto rider assignment / round-robin / smart routing
- Rider GPS tracking
- Google Maps API integration (pluggable interface ready, not implemented)
- Zone-based polygon delivery areas (pin-code mode covers this use case simpler)
- Map UI in customer PWA (no map display, address is text-based)
- Payment gateway changes (delivery charge added to total, existing payment flow handles it)
