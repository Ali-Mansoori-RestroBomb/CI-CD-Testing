/**
 * Unified settings category registry.
 *
 * Each category:
 *   { id, label, icon, gate?, sections: [{ id, label, gate?, render }] }
 *
 * render({ restaurant, refetch, notify, save }) → JSX
 *   save(patchBody) — PATCH /restaurants/me with patchBody, then refetch + notify.
 *   Provided by the shell (Task 2). Components that self-PATCH do NOT use save.
 * gate(restaurant) → boolean  (default () => true)
 *
 * getVisibleCategories(restaurant) filters by:
 *   1. category gate passes, AND
 *   2. at least one section gate passes.
 *   Each returned category's sections list is already filtered.
 */

import ChargesSettings from '../../../components/owner/ChargesSettings.jsx';
import KotSettings from '../../../components/owner/KotSettings.jsx';
import KotStationRouting from '../../../components/owner/KotStationRouting.jsx';
import ServiceAreasCard from '../../../components/owner/ServiceAreasCard.jsx';
import PosDevicesCard from '../../../components/owner/PosDevicesCard.jsx';
import SmartFeaturesSettings from '../../../components/owner/SmartFeaturesSettings.jsx';
import LoyaltySettings from '../../../components/owner/LoyaltySettings.jsx';
import NotificationSettings from '../../../components/owner/NotificationSettings.jsx';
import OperatingHoursSettings from '../../../components/owner/OperatingHoursSettings.jsx';
import CategoryColorsSettings from '../../../components/owner/CategoryColorsSettings.jsx';
import DiscountPresetsSettings from '../../../components/owner/DiscountPresetsSettings.jsx';
import UpiQrSettings from '../../../components/owner/UpiQrSettings.jsx';
import ReceiptDesigner from '../../../components/owner/ReceiptDesigner.jsx';
import PrinterModeSelector from '../../../components/owner/PrinterModeSelector.jsx';
import PaperWidthSelector from '../../../components/owner/PaperWidthSelector.jsx';
import InventoryLockSettings from '../../../components/owner/InventoryLockSettings.jsx';
import FastKeysSection from './sections/FastKeysSection.jsx';

import { hasPlanFeature } from '../../../config/plans.js';

// Placeholder section components — bodies filled in by Tasks 3-5.
import BusinessTypeSection from './sections/BusinessTypeSection.jsx';
import QsrCounterSection from './sections/QsrCounterSection.jsx';
import TableSessionsSection from './sections/TableSessionsSection.jsx';
import PwaApprovalSection from './sections/PwaApprovalSection.jsx';
import PwaCustomerCaptureSection from './sections/PwaCustomerCaptureSection.jsx';
import StockAvailabilitySection from './sections/StockAvailabilitySection.jsx';
import HideUnavailableSection from './sections/HideUnavailableSection.jsx';
import UpsellSection from './sections/UpsellSection.jsx';
import FastPosTogglesSection from './sections/FastPosTogglesSection.jsx';
import ZonePricingSection from './sections/ZonePricingSection.jsx';
import PaymentSection from './sections/PaymentSection.jsx';
import DeliveryAreaSection from './sections/DeliveryAreaSection.jsx';
import KitchenAbsorbedSection from './sections/KitchenAbsorbedSection.jsx';
import BrowserPushSection from './sections/BrowserPushSection.jsx';
import CashRegisterReminderSection from './sections/CashRegisterReminderSection.jsx';
import CashRegisterAutoCloseSection from './sections/CashRegisterAutoCloseSection.jsx';
import ActiveSessionsSection from './sections/ActiveSessionsSection.jsx';
import CurrentPlanSection from './sections/CurrentPlanSection.jsx';
import WhatsappSection from './sections/WhatsappSection.jsx';
import OfflineSection from './sections/OfflineSection.jsx';
import KioskSettingsSection from './sections/KioskSettingsSection.jsx';
import WebAddressSection from './sections/WebAddressSection.jsx';
import BusinessPageSection from './sections/BusinessPageSection.jsx';
import KdsScreensSection from './sections/KdsScreensSection.jsx';
import KitchenDisplaySection from './sections/KitchenDisplaySection.jsx';
import HrSelfMarkingSection from './sections/HrSelfMarkingSection.jsx';

// ---------------------------------------------------------------------------
// Inline SVG icons — 20×20 viewBox, 1.5 stroke-width, currentColor, no fill.
// Consistent stroke linecap/linejoin: round. No emoji.
// ---------------------------------------------------------------------------

const IconGeneral = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Store / building */}
    <path d="M3 10.5 L10 4 L17 10.5 V17 a1 1 0 01-1 1 H4 a1 1 0 01-1-1 V10.5z" />
    <path d="M7.5 18 v-5.5 h5 V18" />
  </svg>
);

const IconOrdering = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Shopping bag */}
    <path d="M6.5 8 A3.5 3.5 0 0 1 10 4.5 A3.5 3.5 0 0 1 13.5 8" />
    <path d="M4 8 h12 l-1 8.5 H5 L4 8z" />
  </svg>
);

const IconUpsell = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Sparkles — suggested add-ons */}
    <path d="M8 3 l1.4 3.6 L13 8 l-3.6 1.4 L8 13 l-1.4-3.6 L3 8 l3.6-1.4 z" />
    <path d="M15 12 l.7 1.8 1.8.7 -1.8.7 -.7 1.8 -.7-1.8 -1.8-.7 1.8-.7 z" />
  </svg>
);

const IconFastPos = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Lightning bolt */}
    <path d="M11.5 3 L5 11 h6 L8.5 17 L15.5 9 H9.5 L11.5 3z" />
  </svg>
);

const IconKitchen = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Flame */}
    <path d="M10 17.5 C6.5 16 4 13.5 4 10 c0-2.5 1.5-4.5 3.5-5.5 C7 6.5 8.5 8 8.5 8 c0-2.5 2-5 4-6 0 2 1 3.5 2.5 4.5 C17 8 16.5 11 16.5 11.5 c0 3-3 5.5-6.5 6z" />
    <path d="M10 17.5 C9 16.5 8 14.5 8 13 a3 3 0 0 1 4 0 c0 1.5-1 3.5-2 4.5z" />
  </svg>
);

const IconBilling = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Credit card */}
    <rect x="2" y="5.5" width="16" height="10" rx="1.5" />
    <path d="M2 9.5 h16" />
    <path d="M5.5 13 h3" />
    <path d="M12.5 13 h2" />
  </svg>
);

const IconDelivery = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Delivery truck */}
    <path d="M2 6 h10 v7.5 H2 V6z" />
    <path d="M12 8.5 h3.5 L18 11.5 v2 h-6 V8.5z" />
    <circle cx="5" cy="14.5" r="1.5" />
    <circle cx="15" cy="14.5" r="1.5" />
  </svg>
);

const IconNotifications = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* Bell */}
    <path d="M5 9 a5 5 0 0 1 10 0 v4 l1.5 2 H3.5 L5 13 V9z" />
    <path d="M8.5 15.5 a1.5 1.5 0 0 0 3 0" />
  </svg>
);

const IconAccount = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="20"
    height="20"
    aria-hidden="true"
  >
    {/* User */}
    <circle cx="10" cy="7" r="3.5" />
    <path d="M3 18 c0-3.5 3-6 7-6 s7 2.5 7 6" />
  </svg>
);

// ---------------------------------------------------------------------------
// Category registry
// ---------------------------------------------------------------------------

const IconWhatsapp = (
  <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20" aria-hidden="true">
    {/* WhatsApp glyph — speech bubble with phone handset */}
    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0012.04 2zm0 1.67c2.2 0 4.26.86 5.82 2.42a8.18 8.18 0 012.41 5.82c0 4.54-3.7 8.24-8.25 8.24-1.48 0-2.93-.4-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.19 8.19 0 01-1.26-4.38c.01-4.54 3.7-8.24 8.26-8.24zm-4.53 4.93c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.57.18 1.1.16 1.51.1.46-.07 1.42-.58 1.62-1.14.2-.56.2-1.04.14-1.14-.06-.1-.22-.16-.46-.28-.24-.12-1.42-.7-1.64-.78-.22-.08-.38-.12-.54.12-.16.24-.62.78-.76.94-.14.16-.28.18-.52.06-.24-.12-1.01-.37-1.93-1.19-.71-.63-1.19-1.42-1.33-1.66-.14-.24-.02-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.3-.74-1.78-.2-.47-.4-.4-.54-.41h-.46z" />
  </svg>
);

const IconOffline = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="20" height="20" aria-hidden="true">
    {/* cloud with a sync/offline slash */}
    <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
    <path d="M3 3l18 18" />
  </svg>
);

const IconKiosk = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="20" height="20" aria-hidden="true">
    {/* Tablet */}
    <rect x="4" y="2.5" width="12" height="15" rx="1.5" />
    <path d="M9 15 h2" />
  </svg>
);

const IconHr = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="20" height="20" aria-hidden="true">
    {/* Badge / id card with a check — self-marking attendance */}
    <rect x="3" y="4" width="14" height="12" rx="2" />
    <circle cx="7.5" cy="9" r="1.5" />
    <path d="M5.5 13 c0.5-1.5 3-1.5 4-0.3" />
    <path d="M12 8.5 l1 1 2-2" />
  </svg>
);

export const SETTINGS_CATEGORIES = [
  // ── 1. General ────────────────────────────────────────────────────────────
  {
    id: 'general',
    label: 'General',
    icon: IconGeneral,
    sections: [
      {
        id: 'business-type',
        label: 'Business type',
        render: ({ restaurant }) => (
          <BusinessTypeSection restaurant={restaurant} />
        ),
      },
      {
        id: 'web-address',
        label: 'Your link (web address)',
        render: ({ restaurant, refetch, notify }) => (
          <WebAddressSection restaurant={restaurant} refetch={refetch} notify={notify} />
        ),
      },
      {
        id: 'business-page',
        label: 'Business page & policies',
        render: ({ restaurant, refetch, notify }) => (
          <BusinessPageSection restaurant={restaurant} refetch={refetch} notify={notify} />
        ),
      },
      {
        id: 'operating-hours',
        label: 'Operating hours',
        render: ({ restaurant, save }) => (
          <OperatingHoursSettings
            settings={restaurant?.settings}
            onSave={({ operatingHours, businessDayStart }) =>
              save({ settings: { operatingHours, businessDayStart } })
            }
          />
        ),
      },
      {
        id: 'qsr-counter',
        label: 'QSR / Counter mode',
        gate: (r) => r?.segment === 'qsr',
        render: ({ restaurant, refetch, notify }) => (
          <QsrCounterSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
    ],
  },

  // ── 2. Ordering & service ─────────────────────────────────────────────────
  {
    id: 'ordering',
    label: 'Ordering & service',
    icon: IconOrdering,
    sections: [
      {
        id: 'table-sessions',
        label: 'Dine-in table sessions',
        gate: (r) => r?.segment !== 'cloud_kitchen',
        render: ({ restaurant, refetch, notify, save }) => (
          <TableSessionsSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
            save={save}
          />
        ),
      },
      {
        id: 'pwa-approval',
        label: 'PWA order approval',
        gate: (r) => r?.segment !== 'cloud_kitchen',
        render: ({ restaurant, refetch, notify, save }) => (
          <PwaApprovalSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
            save={save}
          />
        ),
      },
      {
        id: 'pwa-customer-capture',
        label: 'Customer details (PWA)',
        gate: (r) => r?.segment !== 'cloud_kitchen',
        render: ({ restaurant, refetch, notify, save }) => (
          <PwaCustomerCaptureSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
            save={save}
          />
        ),
      },
      {
        id: 'stock-availability',
        label: 'Out-of-stock dishes',
        render: ({ restaurant, refetch, notify, save }) => (
          <StockAvailabilitySection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
            save={save}
          />
        ),
      },
      {
        id: 'hide-unavailable',
        label: 'Switched-off dishes in the customer app',
        render: ({ restaurant, refetch, notify, save }) => (
          <HideUnavailableSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
            save={save}
          />
        ),
      },
    ],
  },

  // ── Upsell ────────────────────────────────────────────────────────────────
  {
    id: 'upsell',
    label: 'Upsell',
    icon: IconUpsell,
    gate: (r) => hasPlanFeature(r, 'upsell'),
    sections: [
      {
        id: 'upsell',
        label: 'Upsell suggestions',
        render: ({ restaurant, refetch, notify }) => (
          <UpsellSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
    ],
  },

  // ── 3. Fast POS ───────────────────────────────────────────────────────────
  {
    id: 'fast-pos',
    label: 'Fast POS',
    icon: IconFastPos,
    gate: (r) => hasPlanFeature(r, 'fastPos'),
    sections: [
      {
        id: 'fast-pos-toggles',
        label: 'Fast POS settings',
        render: ({ restaurant, save, refetch, notify }) => (
          <FastPosTogglesSection
            restaurant={restaurant}
            save={save}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        id: 'category-colours',
        label: 'Category colours',
        render: ({ restaurant, save }) => (
          <CategoryColorsSettings
            settings={restaurant?.settings}
            onSave={({ categoryColors }) => save({ settings: { categoryColors } })}
          />
        ),
      },
      {
        id: 'discount-presets',
        label: 'Discount presets',
        render: ({ restaurant, save }) => (
          <DiscountPresetsSettings
            settings={restaurant?.settings}
            onSave={({ discounts }) => save({ settings: { discounts } })}
          />
        ),
      },
      {
        id: 'keyboard-shortcuts',
        label: 'Keyboard shortcuts',
        render: ({ restaurant, save }) => (
          <FastKeysSection save={save} restaurant={restaurant} />
        ),
      },
    ],
  },

  // ── 4. Kitchen & printing ─────────────────────────────────────────────────
  {
    id: 'kitchen',
    label: 'Kitchen & printing',
    icon: IconKitchen,
    sections: [
      {
        id: 'kot',
        label: 'KOT settings',
        render: ({ restaurant, refetch, notify }) => (
          <KotSettings
            restaurant={restaurant}
            onSettingsSaved={() => {
              refetch();
              notify('success', 'Saved');
            }}
          />
        ),
      },
      {
        // Advisory features the plan already includes, plus how the kitchen screen
        // groups work. Flag-gated like the two sections below: house rule is new
        // features ship OFF everywhere and go to Sip & Kush first. Nothing here
        // grants a feature — the checkboxes can only switch one off (see
        // getPlanFeatures), so a store that never opens this screen is unaffected.
        id: 'smart-features',
        label: 'Smart features',
        gate: (r) => r?.flags?.smartFeatures === true,
        render: ({ restaurant, refetch, notify }) => (
          <SmartFeaturesSettings
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Saved'); }}
          />
        ),
      },
      {
        // Beside the KOT toggles — it is a KOT concern, not a printer-mode one.
        id: 'kot-routing',
        label: 'KOT printer routing',
        // Per-store opt-in, off by default. Most kitchens run one printer and one
        // ticket; showing them a routing table invites a mis-set that splits their
        // slips. The server ignores routing for the same stores (kot.service.js).
        gate: (r) => r?.flags?.kotStationRouting === true,
        render: ({ restaurant, refetch, notify }) => (
          <KotStationRouting
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Routing saved'); }}
          />
        ),
      },
      {
        id: 'service-areas',
        label: 'Service areas',
        // Per-store opt-in. An outlet with one counter has nothing to route.
        gate: (r) => r?.flags?.areaPrinterRouting === true,
        render: ({ restaurant, refetch, notify }) => (
          <ServiceAreasCard
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Service areas saved'); }}
          />
        ),
      },
      {
        id: 'pos-devices',
        label: 'Tills',
        gate: (r) => r?.flags?.areaPrinterRouting === true,
        render: ({ restaurant, refetch, notify }) => (
          <PosDevicesCard
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Till updated'); }}
          />
        ),
      },
      {
        id: 'paper-width',
        label: 'Paper size',
        render: ({ restaurant, refetch, notify }) => (
          <PaperWidthSelector
            restaurant={restaurant}
            notify={notify}
            onSaved={() => { refetch(); notify('success', 'Paper size saved'); }}
          />
        ),
      },
      {
        id: 'printer-mode',
        label: 'Printer mode',
        render: ({ restaurant, refetch, notify }) => (
          <PrinterModeSelector
            restaurant={restaurant}
            onSettingsSaved={() => {
              refetch();
              notify('success', 'Saved');
            }}
          />
        ),
      },
      {
        id: 'kitchen-extras',
        label: 'Kitchen settings',
        render: ({ restaurant, refetch, notify }) => (
          <KitchenAbsorbedSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        // Same devices section as print agents (printer-mode, above) — a
        // paired kitchen screen and a paired print agent are the same kind
        // of thing to an owner, just two different device kinds.
        //
        // Flag-gated: house rule is new features ship OFF everywhere and go
        // to Sip & Kush first (see set-store-flag.js). An outlet without the
        // flag must not see this section at all, not a disabled one — same
        // gate shape as kot-routing, above.
        id: 'kitchen-screens',
        label: 'Kitchen screens',
        gate: (r) => r?.flags?.tvKds === true,
        render: ({ restaurant, notify }) => (
          <KdsScreensSection restaurant={restaurant} notify={notify} />
        ),
      },
      {
        // The ONE place every kitchen-screen behaviour lives (spec 2026-10-07-unified-kds).
        // Gated like every new section: flags.unifiedKds, Sip & Kush first.
        id: 'kitchen-display',
        label: 'Kitchen display',
        gate: (r) => r?.flags?.unifiedKds === true,
        render: ({ restaurant, refetch, notify }) => (
          <KitchenDisplaySection restaurant={restaurant} refetch={refetch} notify={notify} />
        ),
      },
    ],
  },

  // ── 5. Billing & charges ──────────────────────────────────────────────────
  {
    id: 'billing',
    label: 'Billing & charges',
    icon: IconBilling,
    sections: [
      {
        // The ONE place bill design lives — logo, sections, footer, UPI QR.
        // Previously duplicated under Fast POS, which drifted from this screen
        // and silently switched the UPI QR off.
        id: 'receipt-designer',
        label: 'Receipt designer',
        render: ({ restaurant, save }) => (
          <ReceiptDesigner
            settings={restaurant?.settings}
            restaurant={restaurant}
            logoPrint={restaurant?.logoPrint}
            onSave={({ settings: billSettings }) => save({ settings: billSettings })}
          />
        ),
      },
      {
        id: 'charges',
        label: 'Charges & GST',
        render: ({ restaurant, save }) => (
          <ChargesSettings
            settings={restaurant?.settings}
            onSave={({ charges, gstRatePercent }) =>
              save({ settings: { charges, gstRatePercent } })
            }
          />
        ),
      },
      {
        id: 'zone-pricing',
        label: 'Zone pricing',
        render: ({ restaurant, save, refetch, notify }) => (
          <ZonePricingSection
            restaurant={restaurant}
            save={save}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        // Moved here from Fast POS. It never belonged there: `upiId` is what the
        // PRINTED bill turns into a scannable QR, so it applies to every store —
        // but the Fast POS category is gated on the fastPos plan feature, which
        // meant a store without Fast POS could not reach its own UPI settings at
        // all. Sitting next to the gateways is also where an owner looks for it.
        id: 'upi-pos',
        label: 'UPI payment QR',
        render: ({ restaurant, save }) => (
          <UpiQrSettings
            restaurant={restaurant}
            onSave={({ paymentConfig }) => save({ paymentConfig })}
          />
        ),
      },
      {
        id: 'payment-gateway',
        label: 'Payment & online gateways',
        render: ({ restaurant, refetch, notify }) => (
          <PaymentSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        id: 'cash-register-reminders',
        label: 'Cash register reminders',
        gate: (r) => hasPlanFeature(r, 'shiftReports'),
        render: ({ restaurant, save, refetch, notify }) => (
          <CashRegisterReminderSection
            restaurant={restaurant}
            save={save}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        id: 'cash-register-auto-close',
        label: 'Cash register auto-close',
        gate: (r) => hasPlanFeature(r, 'shiftReports'),
        render: ({ restaurant, save, refetch }) => (
          <CashRegisterAutoCloseSection
            restaurant={restaurant}
            save={save}
            refetch={refetch}
          />
        ),
      },
    ],
  },

  // ── 6. Delivery ───────────────────────────────────────────────────────────
  {
    id: 'delivery',
    label: 'Delivery',
    icon: IconDelivery,
    gate: (r) => !!r?.settings?.deliveryEnabled || r?.segment === 'cloud_kitchen',
    sections: [
      {
        id: 'delivery-area',
        label: 'Delivery area, charges & ETA',
        render: ({ restaurant, refetch, notify }) => (
          <DeliveryAreaSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
    ],
  },

  // ── 7. Notifications ──────────────────────────────────────────────────────
  {
    id: 'notifications',
    label: 'Notifications',
    icon: IconNotifications,
    sections: [
      {
        id: 'notification-sounds',
        label: 'Alert types & sounds',
        render: ({ restaurant }) => (
          <NotificationSettings restaurantId={restaurant?._id} />
        ),
      },
      {
        id: 'browser-push',
        label: 'Browser push',
        gate: (r) => hasPlanFeature(r, 'push'),
        render: ({ restaurant, refetch, notify }) => (
          <BrowserPushSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
    ],
  },

  // ── 8. Account & plan ─────────────────────────────────────────────────────
  {
    id: 'account',
    label: 'Account & plan',
    icon: IconAccount,
    sections: [

      {
        // Security control, so it lives with the account rather than with
        // inventory operations. Gated on the inventory plan feature — no point
        // offering a lock for a module the outlet cannot use.
        id: 'inventory-lock',
        label: 'Inventory password',
        gate: (r) => hasPlanFeature(r, 'inventory'),
        render: ({ restaurant, refetch, notify }) => (
          <InventoryLockSettings restaurant={restaurant} notify={notify} onSaved={refetch} />
        ),
      },      {
        id: 'current-plan',
        label: 'Current plan',
        render: ({ restaurant, refetch, notify }) => (
          <CurrentPlanSection
            restaurant={restaurant}
            refetch={refetch}
            notify={notify}
          />
        ),
      },
      {
        id: 'loyalty',
        label: 'Loyalty program',
        render: ({ restaurant, save }) => (
          <LoyaltySettings
            restaurant={restaurant}
            onSave={({ loyalty }) => save({ settings: { loyalty } })}
          />
        ),
      },
      {
        id: 'active-sessions',
        label: 'Active sessions & devices',
        render: ({ restaurant }) => (
          <ActiveSessionsSection restaurant={restaurant} />
        ),
      },
    ],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    icon: IconWhatsapp,
    gate: (r) => hasPlanFeature(r, 'whatsapp'),
    sections: [
      {
        id: 'whatsapp',
        label: 'WhatsApp connection & e-bill',
        render: ({ restaurant, refetch, notify }) => (
          <WhatsappSection restaurant={restaurant} refetch={refetch} notify={notify} />
        ),
      },
    ],
  },
  {
    id: 'offline',
    label: 'Offline mode',
    icon: IconOffline,
    gate: (r) => hasPlanFeature(r, 'offlineMode'),
    sections: [
      {
        id: 'offline',
        label: 'Offline mode & sync',
        render: () => <OfflineSection />,
      },
    ],
  },
  {
    id: 'kiosk',
    label: 'Kiosk',
    icon: IconKiosk,
    gate: (r) => hasPlanFeature(r, 'kioskMode'),
    sections: [
      {
        id: 'kiosk-settings',
        label: 'Kiosk mode',
        render: ({ restaurant, notify }) => (
          <KioskSettingsSection restaurant={restaurant} notify={notify} />
        ),
      },
    ],
  },
  {
    // HR self-marking (project B). Two gates, both required, same as the
    // /hr/* nav links in OwnerLayout.jsx: the `hr` plan feature (Growth+) AND
    // the per-outlet `hrms` flag — new feature, ships dark, Sip & Kush first.
    id: 'hr',
    label: 'HR self-marking',
    icon: IconHr,
    gate: (r) => hasPlanFeature(r, 'hr') && r?.flags?.hrms === true,
    sections: [
      {
        id: 'hr-self-marking',
        label: 'Self-marking',
        render: ({ restaurant, save, notify }) => (
          <HrSelfMarkingSection restaurant={restaurant} save={save} notify={notify} />
        ),
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Gating helper
// ---------------------------------------------------------------------------

/**
 * Returns categories visible for the given restaurant:
 * - category gate passes (or no gate)
 * - at least 1 section gate passes (or no gate)
 * Each returned category has its sections list pre-filtered.
 */
export function getVisibleCategories(restaurant) {
  return SETTINGS_CATEGORIES.reduce((acc, category) => {
    // 1. Category gate
    if (category.gate && !category.gate(restaurant)) return acc;

    // 2. Filter sections
    const visibleSections = category.sections.filter(
      (section) => !section.gate || section.gate(restaurant),
    );

    // 3. Only include category if it has at least one visible section
    if (visibleSections.length === 0) return acc;

    acc.push({ ...category, sections: visibleSections });
    return acc;
  }, []);
}
