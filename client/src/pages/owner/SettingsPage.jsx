/**
 * Thin re-export wrapper so existing imports in App.jsx and any other
 * callsites continue to work without change.
 *
 * All logic has moved into the two-pane shell:
 *   client/src/pages/owner/settings/SettingsLayout.jsx
 */
import SettingsLayout from './settings/SettingsLayout.jsx';

export default function SettingsPage() {
  return <SettingsLayout />;
}
