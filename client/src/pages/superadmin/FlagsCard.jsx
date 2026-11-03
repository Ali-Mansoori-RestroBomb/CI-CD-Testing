// client/src/pages/superadmin/FlagsCard.jsx
const FLAGS = [
  { key: 'spotMapOrdering', label: 'Spot map ordering (cafe/QSR)' },
  { key: 'spotMapAreaSections', label: 'Spot map: section per named area' },
  { key: 'spotMapShortLabels', label: 'Spot map: show a short spot label on the tile' },
  { key: 'spotMapLargeTiles', label: 'Spot map: larger tiles (fewer per row)' },
  { key: 'spotMapTakeawayBelow', label: 'Spot map: takeaway cards below the tables' },
  { key: 'openItems', label: 'Fast POS: open items (typed name + price)' },
  { key: 'unifiedInventoryPage', label: 'Unified inventory page' },
  { key: 'inventoryHome', label: 'Inventory home (Direction D task tiles)' },
  { key: 'posVoiceSpine', label: 'Chotu: voice master switch (off = no voice anywhere)' },
  { key: 'posVoiceServerDraft', label: 'Chotu: server-side voice order draft (pocket mode)' },
];

export default function FlagsCard({ restaurant, onToggle }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5">
      <h3 className="mb-3 text-sm font-semibold text-gray-700">Feature flags</h3>
      <div className="space-y-3">
        {FLAGS.map((f) => (
          <label key={f.key} className="flex items-center gap-3 text-sm text-gray-700">
            <input
              type="checkbox"
              aria-label={f.label}
              checked={restaurant.flags?.[f.key] ?? false}
              onChange={(e) => onToggle(f.key, e.target.checked)}
              className="rounded border-gray-300"
            />
            {f.label}
          </label>
        ))}
      </div>
    </div>
  );
}
