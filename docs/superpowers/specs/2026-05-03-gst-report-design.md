# GST Report — Period Export (with B2B invoicing)

**Date:** 2026-05-03
**Owner:** Sahil
**Parent plan:** `2026-05-03-petpooja-parity-gap-analysis.md` — Week 1-2, item #1.
**Strategy:** Free tier (Petpooja parity). No `requirePlanFeature` gate.

## Problem

Restaurant owners need to give their CA a clean, period-bounded record of GST collected, so the CA can file GSTR-1 / GSTR-3B without retyping data from individual invoices. Today they screenshot dashboards or count from physical bills — error-prone and slow.

Petpooja ships this as a "GST Report" download. Free Petpooja-parity means we ship an equivalent.

Secondary problem: RestroBomb has no way to issue a B2B tax invoice today (no field captures customer GSTIN). Hotels, corporate-catering venues, and business-meeting restaurants need this. Bundling it into this spec because the report is the consumer that makes B2B billing useful — and shipping them together avoids a half-feature where you can mark a bill B2B but the CA can't see it separately.

## Audience & success criteria

- **Primary:** the owner's CA. Receives a CSV they can pivot in Excel; numbers reconcile with the customer-facing invoices byte-for-byte.
- **Secondary:** the owner. Sees a PDF with summary on page 1 and bill detail after, plus an inline preview on screen before downloading.
- Success: owner generates a month's GST report in <10 seconds, forwards CSV to CA, CA files GSTR-1 without follow-up questions about Swiggy/Zomato totals or cancelled bills.

## Scope

### In scope (v1)

- New endpoint `GET /api/v1/restaurants/:rid/reports/gst` with three formats: `json` (default, in-app preview), `csv`, `pdf`.
- New `Order.billing` subdoc fields for B2B GSTIN capture.
- Inline B2B invoice toggle in dine-in `BillManagementModal` and QSR/FastPOS payment flow.
- Invoice PDF (`invoice.service.js`) renders "Tax Invoice" + customer GSTIN when B2B; unchanged otherwise.
- New page `/reports/gst` with date-range presets + inline preview + download buttons.
- New `/reports` hub layout with tabbed nav. `/shift-reports` migrates under it as `/reports/shifts` (with 301 redirect from old path).

### Out of scope (v1) — see "GST v2" section in `2026-05-03-petpooja-parity-gap-analysis.md` for trigger conditions

- E-invoice (NIC IRN/QR)
- GSTR-1 JSON export for direct upload to GSTN portal
- HSN-wise summary, multiple GST rate brackets per restaurant
- IGST / inter-state sales
- Save customer GSTIN to `Customer` model (cross-visit memory) — fold into Week 7-8 CRM work
- Email the report on schedule — fold into Week 1-2 Daily Summary Email feature
- B2B capture on take-order / delivery POS paths
- Caching of generated reports

## Architecture

### Backend

**Endpoint**

```
GET /api/v1/restaurants/:rid/reports/gst?from=YYYY-MM-DD&to=YYYY-MM-DD&format=json|csv|pdf
```

- Auth: `requireOwnerOrManager` (no plan gate — free tier).
- Defaults: `format=json`, period defaults to "last month" in restaurant TZ if `from` / `to` omitted.
- Validation: `from <= to`; both valid YYYY-MM-DD; period not more than 1 year.
- 400 on validation failure with friendly message.
- Returns: `application/json` (preview), `text/csv` (CSV download), or `application/pdf` (PDF download). `Content-Disposition: attachment` for csv/pdf with filename `gst-report-<rid>-<from>-to-<to>.<ext>`.

**New files**

| File | Purpose |
|---|---|
| `server/src/controllers/gstReport.controller.js` | Single handler `getGstReport(req, res)` — branches on `format`. |
| `server/src/services/gstReport.service.js` | `buildGstReportData()` (data assembly), `renderGstReportCsv()`, `renderGstReportPdf()`. |
| `server/src/utils/dateRange.js` | Extracted shared `dateRangeInTZ(raw, timeZone)` helper. |
| `server/test/gstReport.service.test.js` | Service unit tests. |
| `server/test/gstReport.controller.test.js` | Controller integration tests. |

**Modified files**

| File | Change |
|---|---|
| `server/src/models/Order.js` | Add `billing: { gstin, legalName, isB2B }` subdoc. |
| `server/src/services/invoice.service.js` | Accept optional `billing` arg; render "Tax Invoice" header + customer GSTIN/legal-name block when present. |
| `server/src/services/sessionBill.service.js` | Accept `billing` from request; copy onto every Order in the session at close. |
| `server/src/controllers/sessionBill.controller.js` (or wherever closeSession lives) | Validate `billing.gstin` against GSTIN regex; 400 on invalid. |
| `server/src/controllers/order.controller.js` (QSR/FastPOS create-order) | Accept and validate `billing` on payload. |
| `server/src/controllers/todayReport.controller.js`, `inventory.controller.js` | Replace local `dateRangeInTZ` with import from `utils/dateRange.js`. |
| `server/src/routes/restaurant.routes.js` (or wherever reports route group lives) | Register the new endpoint. |

### Frontend

**New files**

| File | Purpose |
|---|---|
| `client/src/layouts/ReportsLayout.jsx` | Tabbed top-bar layout for the `/reports/*` route tree. |
| `client/src/pages/owner/ReportsGstPage.jsx` | The GST report page itself. |
| `client/src/components/billing/B2BInvoiceFields.jsx` | Reusable toggle + GSTIN/legal-name fields used in BillManagementModal and QsrPosPage. |
| `client/src/api/reports.js` | API client functions for the reports endpoint. |

**Modified files**

| File | Change |
|---|---|
| `client/src/App.jsx` | Add `/reports/*` routes nested under `OwnerLayout`; redirect `/shift-reports` → `/reports/shifts`. |
| `client/src/layouts/OwnerLayout.jsx` (sidebar nav) | Replace "Shift Reports" item with "Reports" item linking to `/reports`. |
| `client/src/pages/owner/ShiftReportsPage.jsx` | Rename to `ReportsShiftsPage.jsx` (or keep file, just re-route). Content unchanged. |
| `client/src/components/BillManagementModal.jsx` (verify exact filename in implementation) | Render `<B2BInvoiceFields />` above payment-method selector. Wire submit to include `billing` in close-session payload. |
| `client/src/pages/owner/QsrPosPage.jsx` | Render `<B2BInvoiceFields />` in the cart sidebar checkout section. Wire submit similarly. |

## Data model

### `Order.billing` subdoc

```js
billing: {
  gstin: { type: String, default: null },        // 15-char validated
  legalName: { type: String, default: null },    // for the invoice header
  isB2B: { type: Boolean, default: false }       // derived flag for fast filtering
}
```

- Default values for old documents → backward compatible, no migration.
- Stored on every `Order` (including each Order within a dine-in session — copied at session close from the request payload).
- Aggregator orders (Swiggy / Zomato) never have `isB2B = true`. The report defensively ignores it on aggregator rows.

### GSTIN validation

Regex: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`
- 2-digit state code + 10-char PAN + entity code + literal `Z` + checksum.
- Validated at the controller boundary (clearer error messages than schema-level).
- Inline frontend validation in `B2BInvoiceFields` mirrors the regex.

## Report contents

### Row = one customer-facing invoice

- **Dine-in:** one row per `TableSession` bill (the bill the customer received).
- **Counter (QSR/FastPOS) / direct delivery:** one row per `Order`.
- **Aggregator (Swiggy/Zomato):** one row per `Order` (informational only; uses `externalOrderId` as bill identifier).

### Tax computation per row

The report MUST reuse the per-bill tax helper from `sessionBill.service.js` rather than re-derive — otherwise drift between the customer's invoice and the report becomes possible. Math (mirroring current behavior):

```
taxableValue = subtotal − discounts − offers     # post-discount, pre-tax
cgst         = taxableValue × (gstRatePercent / 200)
sgst         = taxableValue × (gstRatePercent / 200)
totalTax     = cgst + sgst
grandTotal   = taxableValue + totalTax
```

**Known v1 limitation:** today RestroBomb does NOT persist the per-bill tax breakdown to the `Order` model — `sessionBill.service.js` recomputes from `Restaurant.settings.gstRatePercent` on demand. So if the restaurant changes their GST rate mid-period, historical bills in the report will pick up the new rate (silent drift). In practice rate changes are very rare for restaurants (the 5%/18% structure has been stable since 2017), so v1 ships with this limitation and a `warnings[]` entry: `"GST rate changed N times in this period — historical bills use current rate"` whenever the report period spans a `Restaurant.settings.gstRatePercent` change. Persisting `Order.taxBreakdown` at bill close is tracked as a follow-up (see "Future work" section) to be done before the first restaurant requests it.

### PDF layout

**Page 1 — Summary**
- Restaurant header: legal name, GSTIN, address, state code, "GST Report" title.
- Period: `From DD-MMM-YYYY To DD-MMM-YYYY`, generated timestamp (restaurant TZ).
- **Direct Sales** block (filing-relevant):
  - B2C row: bill count, taxable, CGST, SGST, total tax, grand total.
  - B2B row: same columns.
  - Direct Sales total row.
- **Aggregator Sales** block (informational, italicized):
  - One row per vendor (Swiggy / Zomato): bill count, gross value.
  - Footnote: *"GST on aggregator orders is collected and remitted by the aggregator (deemed supplier, post-Jan-2022). These are not included in your filing totals."*
- **Cancelled / Voided** awareness block:
  - Cancelled orders: count, gross value (would-have-been).
  - Voided line items: count, total value-reduction applied to bills.

**Pages 2+ — Detail tables** (page break between sections)
- Section A — Direct Sales B2C: Bill No · Date · Channel · Customer · Taxable · CGST · SGST · Total Tax · Grand Total · Payment Method.
- Section B — Direct Sales B2B: same as A + Customer GSTIN, Customer Legal Name.
- Section C — Aggregator (info): Bill No · Date · Vendor · External Order ID · Gross · Payment Method.

PDF detail tables are capped at **5000 rows total across all three detail sections** (B2C + B2B + Aggregator combined). If exceeded, render summary + first 5000 rows + footer note: *"X more bills truncated — download CSV for full detail."* CSV has no cap.

### CSV layout

Single sheet, sectioned with `== Section ==` markers (CAs pivot in Excel):

```
RestroBomb GST Report
Restaurant, <legal name>
GSTIN, <gstin>
Period, 2026-04-01 to 2026-04-30
Generated, 2026-05-03 14:22 IST

== Summary ==
Section, Bills, Taxable, CGST, SGST, Total Tax, Grand Total
Direct Sales B2C, ...
Direct Sales B2B, ...
Direct Sales Total, ...
Aggregator (info), ..., -, -, -, -, ...

== Direct Sales B2C ==
Bill No, Date, Time, Channel, Customer Name, Taxable, CGST %, CGST, SGST %, SGST, Total Tax, Grand Total, Payment Method
...

== Direct Sales B2B ==
Bill No, Date, Time, Channel, Customer Name, Customer GSTIN, Customer Legal Name, Taxable, CGST %, CGST, SGST %, SGST, Total Tax, Grand Total, Payment Method
...

== Aggregator (Informational) ==
Bill No, Date, Time, Vendor, External Order ID, Gross Value, Payment Method
...

== Cancelled / Voided (Informational) ==
Type, Bill No / Order No, Date, Reason, Value
...
```

CSV is streamed line-by-line — no in-memory collection. No row cap (CSV handles 100k+ rows fine; CAs use Excel pivots, not visual scanning).

### JSON shape (preview)

The same data as the PDF/CSV summary sections, returned as a structured object:

```json
{
  "period": { "from": "2026-04-01", "to": "2026-04-30", "timezone": "Asia/Kolkata" },
  "restaurant": { "legalName": "...", "gstin": "...", "address": "...", "stateCode": "GJ" },
  "directSales": {
    "b2c": { "bills": 142, "taxable": 84500, "cgst": 2112.5, "sgst": 2112.5, "totalTax": 4225, "grandTotal": 88725 },
    "b2b": { "bills": 8, "taxable": 12000, "cgst": 300, "sgst": 300, "totalTax": 600, "grandTotal": 12600 },
    "total": { "bills": 150, "taxable": 96500, "cgst": 2412.5, "sgst": 2412.5, "totalTax": 4825, "grandTotal": 101325 }
  },
  "aggregator": [
    { "vendor": "swiggy", "bills": 67, "grossValue": 23400 },
    { "vendor": "zomato", "bills": 52, "grossValue": 18900 }
  ],
  "cancelledVoided": {
    "cancelledOrders": { "count": 3, "value": 1200 },
    "voidedLines": { "count": 7, "valueReduction": 540 }
  },
  "warnings": []
}
```

`warnings[]` carries non-fatal diagnostics (e.g., `"5 orders had inconsistent tax — falling back to current GST rate"`).

## POS UX

### `B2BInvoiceFields` component contract

```
[ ] Tax invoice for business (B2B)
    ↳ when checked, reveals:
        Customer GSTIN     [ 15-char, masked uppercase, regex validated, ✓/✗ inline indicator ]
        Legal Name         [ free text, required when GSTIN set ]
```

- Submit blocked (parent form's submit disabled) when checkbox is on and either field is invalid.
- On submit, parent form includes `billing: { gstin, legalName, isB2B: true }` in the payload.
- When checkbox off: parent form includes `billing: { gstin: null, legalName: null, isB2B: false }`.

### Where it appears

| Touchpoint | File | Placement |
|---|---|---|
| Dine-in bill close | `BillManagementModal` | Inline, above payment-method selector |
| QSR / FastPOS payment | `QsrPosPage.jsx` | In cart sidebar checkout section |

Take-order page and delivery POS skipped (out of scope for v1).

### Invoice PDF change

`invoice.service.js` accepts an optional `billing` arg. When `billing.isB2B === true && billing.gstin`:
- Document title: "Tax Invoice" (instead of current "Bill of Supply" or whatever the default is).
- Customer block adds two lines: `Customer GSTIN: <gstin>`, `Legal Name: <legalName>`.
- All other layout unchanged.

## Frontend page

`/reports/gst` (`ReportsGstPage.jsx`):

```
┌────────────────────────────────────────────────────────────┐
│ [Last month ▾] [This month] [This FY] [Last FY] [Custom]   │
│                                                             │
│ Showing: 1 Apr 2026 – 30 Apr 2026 (30 days)                 │
│                                       [Download CSV] [PDF] │
├────────────────────────────────────────────────────────────┤
│ [ inline preview — summary blocks, no detail tables ]       │
│                                                             │
│ Direct Sales B2C    142 bills    ₹84,500 taxable    ...     │
│ Direct Sales B2B      8 bills    ₹12,000 taxable    ...     │
│ Direct Sales Total  150 bills    ₹96,500 taxable    ...     │
│                                                             │
│ Aggregator (info)                                           │
│   Swiggy    67 bills    ₹23,400 gross                       │
│   Zomato    52 bills    ₹18,900 gross                       │
│                                                             │
│ Cancelled / Voided (info)                                   │
│   3 cancelled orders    ₹1,200 value                        │
│   7 voided lines        ₹540 value-reduction                │
│                                                             │
│ Download PDF for full bill-level detail.                    │
└────────────────────────────────────────────────────────────┘
```

- Preset chips drive `from` / `to`. "Custom" expands two date pickers.
- Preview body fetched via `?format=json` whenever `from`/`to` change.
- Download buttons link to the same endpoint with `?format=csv` or `?format=pdf`.

### Empty / error states

| Condition | UI |
|---|---|
| No bills in period | Preview body shows "No bills in this period." Download buttons disabled. |
| Restaurant has no GSTIN | Preview body shows banner: "Set your GSTIN in Settings → Business to generate this report." Download buttons disabled. CTA link to `/settings`. |
| API error (500) | Preview body shows error message + "Try again" button. |

## Edge cases

| Case | Behavior |
|---|---|
| Restaurant has no GSTIN configured | Preview blocks with CTA to `/settings`. Downloads disabled. |
| GST rate changed mid-period | Per-bill historical tax used (matches what was on the customer's invoice). Never recompute with current rate. |
| Bill closed across midnight | Group by `bill.closedAt` (when tax was computed), not order open time. |
| Timezone | Use `Restaurant.timezone` via the extracted `dateRangeInTZ` util. UTC stored; reported in restaurant TZ. |
| Bill with all line items voided | Still appears with zero values. Bill of record. |
| Cancelled order (`status === 'cancelled'`) | Excluded from Direct Sales. Counted in "Cancelled / Voided" awareness block. |
| Aggregator order with `billing.isB2B = true` | Defensive: aggregator section ignores the flag. Should not happen (B2B field never set on aggregator path). |
| `from > to` or invalid date format | 400, friendly error. |
| Period > 1 year | 400, friendly error. |
| Period entirely in the future | Empty state, no error. |
| GSTIN field captured but invalid format | 400 from POS endpoint with the regex pattern in the message. |
| Very large period (50k+ bills) | CSV: streamed line-by-line. PDF: capped at 5000 detail rows + truncation footer. |
| Concurrent generation by multiple staff | Each request independent; no caching. |

## Testing approach

**Server tests** (`node:test` + `mongodb-memory-server`):

- `gstReport.service.test.js`:
  - Bill grouping (dine-in session aggregates orders; counter = single order).
  - B2C / B2B partition by `billing.isB2B`.
  - Aggregator excluded from Direct Sales totals.
  - Cancelled excluded from Direct Sales, counted in awareness block.
  - Voided lines reduce taxable value (already handled by `sessionBill.service.js`; verify report uses its output).
  - Tax math identity: row totals match `sessionBill.service.js` byte-for-byte across a seeded set.
  - Date-range boundary in IST.
  - Empty period returns empty sections + zero totals.

- `gstReport.controller.test.js`:
  - Returns expected JSON shape for `?format=json`.
  - CSV has expected header rows + section markers.
  - PDF returns a non-empty `application/pdf` buffer.
  - 400 on `from > to`, missing/malformed dates, period > 1 year.
  - 401 without auth, 403 without owner/manager role.

- POS integration:
  - Closing a session with valid `billing.gstin` validates and persists fields to all orders in session.
  - Invalid GSTIN returns 400, no fields written.
  - Invoice PDF for a B2B bill renders "Tax Invoice" + customer GSTIN.

**E2E test** (`e2e/`): one happy-path Playwright spec — owner navigates to `/reports/gst`, selects "Last month", sees preview, downloads CSV, verifies first row.

## Rollout

- **No DB migration.** New `Order.billing` defaults to nulls/false on read.
- **301 redirect** from `/shift-reports` → `/reports/shifts`.
- **Sidebar nav** changes from "Shift Reports" → "Reports" in a single commit.
- **Plan config** unchanged. Free for all tiers.
- **CLAUDE.md** — add a one-line entry under a new "Reports" subsection once merged.

## Future work (called out so it doesn't get lost)

- **Persist `Order.taxBreakdown` at bill close** — eliminates the historical-rate-drift limitation. Adds a `taxBreakdown: { taxableValue, gstRatePercent, cgst, sgst, totalTax }` subdoc populated by `sessionBill.service.js`. Trigger to build: first time a restaurant requests a back-dated GST report after their rate has changed.
- See `2026-05-03-petpooja-parity-gap-analysis.md` "GST v2" section for the full deferred list.

## Implementation sequence (rough)

To inform the writing-plans pass that follows this spec:

1. Extract `dateRangeInTZ` utility + replace existing call sites (small refactor, low risk).
2. Add `Order.billing` subdoc + `B2BInvoiceFields` component.
3. Wire `B2BInvoiceFields` into BillManagementModal + QsrPosPage; update close-session + create-order endpoints to validate + persist.
4. Update `invoice.service.js` to render "Tax Invoice" + customer GSTIN block.
5. Build `gstReport.service.js` (data assembly, then CSV, then PDF).
6. Build `gstReport.controller.js` + register route.
7. Build `ReportsLayout` + migrate `ShiftReportsPage` to `/reports/shifts` (with redirect).
8. Build `ReportsGstPage` with preset chips + inline preview + download buttons.
9. Tests: service unit, controller integration, POS integration, E2E happy path.
10. Update CLAUDE.md.
