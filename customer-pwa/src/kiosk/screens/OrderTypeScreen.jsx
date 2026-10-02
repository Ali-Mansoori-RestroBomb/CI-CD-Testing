/**
 * OrderTypeScreen — "How are you dining?" tile picker.
 *
 * Renders a Dine-in tile and/or a Takeaway tile, gated by which order types
 * are enabled in kiosk config (`{ dineIn, takeaway }`). If only one type is
 * enabled, only that tile renders. Tapping a tile reports the picked value
 * ('dine_in' | 'takeaway') via onPick.
 */
import KioskHeader from './KioskHeader.jsx';
import KioskDoodles from './KioskDoodles.jsx';

const TILES = [
  {
    key: 'dineIn',
    value: 'dine_in',
    label: 'Dine-in',
    testId: 'order-type-dine-in',
    icon: (
      <svg className="h-14 w-14" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
          d="M7 3v6a2 2 0 002 2v10M7 3a2 2 0 00-2 2v4a2 2 0 002 2M7 3a2 2 0 012 2v4a2 2 0 01-2 2m10-8v18M17 3a3 3 0 00-3 3v4a3 3 0 003 3"
        />
      </svg>
    ),
  },
  {
    key: 'takeaway',
    value: 'takeaway',
    label: 'Takeaway',
    testId: 'order-type-takeaway',
    icon: (
      <svg className="h-14 w-14" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
          d="M5 8h14l-1.2 11.2A2 2 0 0115.81 21H8.19a2 2 0 01-1.99-1.8L5 8zM8 8V6a4 4 0 018 0v2"
        />
      </svg>
    ),
  },
];

/**
 * `current`: the type already picked when the customer came BACK from the menu
 * to change it — that tile is marked. `onBack` returns to the menu unchanged.
 */
export default function OrderTypeScreen({ restaurant, orderTypes, onPick, dineInLabel, current = null, onBack }) {
  const tiles = TILES.filter((tile) => orderTypes?.[tile.key]).map((tile) =>
    tile.key === 'dineIn' && dineInLabel ? { ...tile, label: dineInLabel } : tile
  );

  return (
    <div data-testid="kiosk-order-type-screen" className="flex min-h-screen w-full flex-col bg-stone-50">
      <KioskHeader restaurant={restaurant} onBack={onBack} />
      <div className="relative flex flex-1 flex-col items-center justify-center gap-8 px-6 py-10">
      <KioskDoodles />
      <p className="relative z-10 text-2xl font-bold tracking-tight text-stone-900 sm:text-4xl">How would you like to enjoy your meal?</p>
      <div className="relative z-10 grid w-full max-w-2xl grid-cols-1 gap-6 sm:grid-cols-2">
        {tiles.map((tile) => (
          <button
            key={tile.key}
            type="button"
            data-testid={tile.testId}
            onClick={() => onPick(tile.value)}
            aria-pressed={current === tile.value ? 'true' : undefined}
            className={`flex min-h-[220px] flex-col items-center justify-center gap-4 rounded-3xl border bg-white p-8 text-gray-900 shadow-widget transition-transform active:scale-95 ${current === tile.value ? 'border-primary-600 ring-2 ring-primary-600' : 'border-gray-200'}`}
          >
            <span className="text-primary-600">{tile.icon}</span>
            <span className="text-xl font-extrabold sm:text-2xl">{tile.label}</span>
            {current === tile.value && <span className="text-sm font-semibold text-primary-600">Current choice</span>}
          </button>
        ))}
      </div>
      </div>
    </div>
  );
}
