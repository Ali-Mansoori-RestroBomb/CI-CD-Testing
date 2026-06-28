/**
 * BusinessTypeSection — read-only display of the restaurant's segment.
 *
 * The segment is set during onboarding and cannot be changed from Settings.
 * Uses getBusinessSegmentMeta() for the human-readable label + description.
 *
 * No emoji (inline SVG for the icon). Orange/slate Tailwind palette.
 * focus-visible rings on interactive elements (none here — read-only).
 *
 * Props: { restaurant }
 */
import { getBusinessSegmentMeta } from '../../../../config/businessSegments.js';

// Store / building icon (20×20, 1.5 stroke, currentColor)
const IconStore = (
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
    className="shrink-0 text-orange-500"
  >
    <path d="M3 10.5 L10 4 L17 10.5 V17 a1 1 0 01-1 1 H4 a1 1 0 01-1-1 V10.5z" />
    <path d="M7.5 18 v-5.5 h5 V18" />
  </svg>
);

export default function BusinessTypeSection({ restaurant }) {
  const meta = getBusinessSegmentMeta(restaurant?.segment);

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        This controls the language, navigation, and features you see across your dashboard. It is
        set during initial setup and cannot be changed here. Contact platform support if you need a
        different type.
      </p>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-start gap-3">
          {IconStore}
          <div>
            <p className="font-semibold text-slate-900">{meta.label}</p>
            {meta.desc ? <p className="mt-0.5 text-sm text-slate-600">{meta.desc}</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
