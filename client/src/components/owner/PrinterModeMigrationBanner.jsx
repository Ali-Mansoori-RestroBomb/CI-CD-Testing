import { useState } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

export default function PrinterModeMigrationBanner({ restaurant }) {
  const dismissed = restaurant?.dismissedFlags?.printerModeMigration;
  // dismissed === false explicitly means "show banner". true or missing = hide.
  const [hidden, setHidden] = useState(dismissed !== false);

  if (hidden) return null;

  async function dismiss() {
    setHidden(true);
    try {
      await axios.patch('/restaurants/me/dismissed-flags', { printerModeMigration: true });
    } catch (err) {
      console.warn('Failed to persist banner dismissal:', err.message);
    }
  }

  return (
    <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 flex items-center justify-between text-sm">
      <span className="text-blue-900">
        <strong>Printer settings simplified.</strong> Your previous printer mode was migrated. Visit{' '}
        <Link to="/settings" className="underline">Settings &rarr; Printer &amp; Agent</Link> to review.
      </span>
      <button onClick={dismiss} className="ml-4 text-blue-700 hover:text-blue-900 shrink-0">
        Dismiss
      </button>
    </div>
  );
}
