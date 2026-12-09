// PlateEditor — persistent dietary + allergen profile for the Plate feature.
// Tokens are the exact closed-vocab values the brain expects on the /recommend
// body (`dietary[]` and `avoidAllergens[]`). Mismatched tokens are silently
// dropped server-side, so the values here must stay in sync with the brain vocab.
//
// Uses the same Chip visual language as PrefsForm (btn-pill + canvas-700 surface,
// acid border, cream-on-cream selected state) so it looks native in /me.

import { useState } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import { finderStorage } from '../../storage/finderStorage'

// Exact brain tokens — do NOT change these values without updating the backend
// dietary filter gate as well.
const DIETARY = [
  { token: 'pure_veg',         label: 'pure veg' },
  { token: 'jain_available',   label: 'jain' },
  { token: 'vegan_options',    label: 'vegan' },
  { token: 'halal_certified',  label: 'halal' },
  { token: 'no_onion_garlic',  label: 'no onion/garlic' },
  { token: 'eggless_desserts', label: 'eggless desserts' },
]

const ALLERGENS = [
  { token: 'nuts',      label: 'nuts' },
  { token: 'shellfish', label: 'shellfish' },
  { token: 'dairy',     label: 'dairy' },
  { token: 'gluten',    label: 'gluten' },
  { token: 'egg',       label: 'egg' },
  { token: 'soy',       label: 'soy' },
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

export function PlateEditor() {
  const saved = finderStorage.getPlate() || { dietary: [], avoidAllergens: [] }
  const [dietary, setDietary] = useState(saved.dietary)
  const [avoidAllergens, setAvoidAllergens] = useState(saved.avoidAllergens)
  const [savedOk, setSavedOk] = useState(false)

  const toggleDietary = (token) => {
    setDietary((prev) =>
      prev.includes(token) ? prev.filter((t) => t !== token) : [...prev, token]
    )
    setSavedOk(false)
  }

  const toggleAllergen = (token) => {
    setAvoidAllergens((prev) =>
      prev.includes(token) ? prev.filter((t) => t !== token) : [...prev, token]
    )
    setSavedOk(false)
  }

  const handleSave = () => {
    finderStorage.setPlate({ dietary, avoidAllergens })
    setSavedOk(true)
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Dietary */}
      <div>
        <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
          dietary
        </p>
        <div className="flex flex-wrap gap-2">
          {DIETARY.map((d) => (
            <Chip
              key={d.token}
              on={dietary.includes(d.token)}
              onClick={() => toggleDietary(d.token)}
            >
              {d.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Allergens */}
      <div>
        <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
          avoid allergens
        </p>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <Chip
              key={a.token}
              on={avoidAllergens.includes(a.token)}
              onClick={() => toggleAllergen(a.token)}
            >
              {a.label}
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-micro font-mono text-cream-dim leading-snug flex items-center gap-1">
          <AlertTriangle size={11} aria-hidden className="inline mr-1" /> allergens are best-effort — always confirm with staff before ordering.
        </p>
      </div>

      {/* Save */}
      <button
        type="button"
        onClick={handleSave}
        className="btn-pill bg-acid text-canvas text-caption px-4 py-2 self-start transition"
      >
        {savedOk ? <><Check size={13} aria-hidden /> saved</> : 'save plate'}
      </button>
    </div>
  )
}
