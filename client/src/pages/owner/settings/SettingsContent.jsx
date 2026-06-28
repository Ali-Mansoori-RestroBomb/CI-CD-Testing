import Card from '../../../components/ui/Card.jsx';
import { useSettingsToast } from './useSettingsToast.js';
import axios from '../../../api/axiosInstance.js';

/**
 * Right pane of the Settings two-pane shell.
 *
 * Owns:
 *   - toast state (via useSettingsToast)
 *   - save(patchBody) helper — PATCH /restaurants/me → refetch + notify
 *
 * Passes { restaurant, refetch, notify, save } to every section.render().
 *
 * UX notes (ui-ux-pro-max):
 *   - Toast: absolute top-right, aria-live="polite" so screen readers announce it
 *     without stealing focus (Priority 8 — toast-accessibility / toast-dismiss)
 *   - Card per section: consistent elevation-consistent shadow (Priority 4)
 *   - section h2: text-base font-semibold (weight-hierarchy, Priority 6)
 */
export default function SettingsContent({ category, restaurant, refetch }) {
  const { toast, notify } = useSettingsToast();

  /**
   * Shared save helper injected into every section's render context.
   * PATCH /restaurants/me, then refetch + success toast.
   * On failure, shows an error toast with the server message.
   */
  const save = async (patchBody) => {
    try {
      await axios.patch('/restaurants/me', patchBody);
      refetch();
      notify('success', 'Saved');
    } catch (e) {
      notify('error', e?.response?.data?.error || 'Save failed');
    }
  };

  if (!category) return null;

  return (
    <div className="relative min-w-0 flex-1">
      {/* Toast — absolute top-right of the content pane.
          The aria-live container is always mounted so screen readers catch the
          very first announcement (a conditionally-mounted live region is not
          registered by AT until it appears, causing the first update to be
          missed). Only the inner pill toggles. */}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none absolute right-0 top-0 z-10"
      >
        {toast && (
          <span
            className={[
              'block rounded-lg border px-4 py-2.5 text-sm font-medium shadow-md',
              toast.type === 'success'
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-red-200 bg-red-50 text-red-800',
            ].join(' ')}
          >
            {toast.msg}
          </span>
        )}
      </div>

      <div className="space-y-6">
        {category.sections.map((section) => (
          <Card key={section.id}>
            <h2 className="mb-4 text-base font-semibold text-slate-900">{section.label}</h2>
            {section.render({ restaurant, refetch, notify, save })}
          </Card>
        ))}
      </div>
    </div>
  );
}
