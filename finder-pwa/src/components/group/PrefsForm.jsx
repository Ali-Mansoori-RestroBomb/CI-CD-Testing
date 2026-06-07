// PrefsForm — controlled prefs editor for the B3 Group Decision feature.
// Emits the EXACT closed-vocab tokens the brain expects (mismatched tokens are
// silently dropped server-side). Shapes: { username, dietary[], allergens[],
// budgetMax, mood[] }.
//
// Reuses the finder chip visual language (btn-pill + canvas-700 surface, acid
// border, cream-on-cream "selected" state — same as ChipRow / OccasionPicker).

// Friendly subset of the brain's dietary vocab. Tokens are the exact values
// sent to the brain; labels are display-only.
const DIETARY = [
  { token: 'pure_veg',          label: 'pure veg' },
  { token: 'jain_available',    label: 'jain' },
  { token: 'halal_certified',   label: 'halal' },
  { token: 'vegan_options',     label: 'vegan' },
  { token: 'no_onion_garlic',   label: 'no onion/garlic' },
  { token: 'eggless_desserts',  label: 'eggless desserts' },
]

const ALLERGENS = [
  { token: 'nuts',      label: 'nuts' },
  { token: 'dairy',     label: 'dairy' },
  { token: 'gluten',    label: 'gluten' },
  { token: 'shellfish', label: 'shellfish' },
  { token: 'egg',       label: 'egg' },
  { token: 'soy',       label: 'soy' },
]

const MOOD = [
  { token: 'comfort_food',        label: 'comfort food' },
  { token: 'celebratory',         label: 'celebratory' },
  { token: 'casual_hang',         label: 'casual hang' },
  { token: 'work_friendly',       label: 'work friendly' },
  { token: 'quiet_conversation',  label: 'quiet' },
]

function Chip({ on, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={[
        'btn-pill text-caption px-3 py-1.5 border transition',
        on
          ? 'bg-cream text-canvas border-cream'
          : 'bg-canvas-700 text-cream border-acid/40 hover:bg-canvas-600',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

export function PrefsForm({ value, onChange }) {
  // Defensive defaults so the component works uncontrolled-ish too.
  const prefs = {
    username: '',
    dietary: [],
    allergens: [],
    budgetMax: '',
    mood: [],
    ...value,
  }

  const set = (patch) => onChange({ ...prefs, ...patch })

  const toggle = (key, token) => {
    const list = prefs[key] || []
    const next = list.includes(token)
      ? list.filter((t) => t !== token)
      : [...list, token]
    set({ [key]: next })
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Username */}
      <div>
        <label className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim block mb-2">
          your name
        </label>
        <input
          type="text"
          value={prefs.username}
          onChange={(e) => set({ username: e.target.value })}
          placeholder="leave blank for a fun name"
          className="w-full rounded-card bg-canvas-700 text-cream placeholder:text-cream-dim px-4 py-3 border border-acid/30 focus:border-acid focus:outline-none"
        />
      </div>

      {/* Dietary */}
      <div>
        <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
          dietary
        </p>
        <div className="flex flex-wrap gap-2">
          {DIETARY.map((d) => (
            <Chip key={d.token} on={prefs.dietary.includes(d.token)} onClick={() => toggle('dietary', d.token)}>
              {d.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Allergens */}
      <div>
        <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
          avoid (allergens)
        </p>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <Chip key={a.token} on={prefs.allergens.includes(a.token)} onClick={() => toggle('allergens', a.token)}>
              {a.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Mood */}
      <div>
        <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
          mood
        </p>
        <div className="flex flex-wrap gap-2">
          {MOOD.map((m) => (
            <Chip key={m.token} on={prefs.mood.includes(m.token)} onClick={() => toggle('mood', m.token)}>
              {m.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Budget */}
      <div>
        <label className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim block mb-2">
          budget · ₹ per head
        </label>
        <input
          type="number"
          inputMode="numeric"
          min="0"
          value={prefs.budgetMax}
          onChange={(e) => set({ budgetMax: e.target.value })}
          placeholder="optional"
          className="w-full rounded-card bg-canvas-700 text-cream placeholder:text-cream-dim px-4 py-3 border border-acid/30 focus:border-acid focus:outline-none"
        />
      </div>
    </div>
  )
}
