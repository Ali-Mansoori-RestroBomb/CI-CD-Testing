import { useEffect, useRef, useState } from 'react';
import * as api from '../../../api/supportChat.js';

/**
 * Owner/raiser contact for one ticket. Fetched ONLY on an explicit click (the server
 * audits every reveal), never prefetched, and dropped when the ticket changes.
 */
export default function ContactReveal({ ticketId }) {
  const [contact, setContact] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const idRef = useRef(ticketId);

  useEffect(() => { idRef.current = ticketId; setContact(null); setError(''); setBusy(false); }, [ticketId]);

  const reveal = async () => {
    const asked = ticketId;
    setBusy(true); setError('');
    try {
      const c = await api.revealContact(asked);
      if (idRef.current === asked) setContact(c);
    } catch (err) {
      if (idRef.current !== asked) return;
      setError(err?.response?.data?.error || 'Could not load contact details.');
    } finally {
      if (idRef.current === asked) setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border p-3 text-sm">
      {!contact && (
        <button type="button" onClick={reveal} disabled={busy} className="rounded bg-gray-900 px-3 py-1.5 text-xs text-white disabled:opacity-50">
          Show contact
        </button>
      )}
      <p className="mt-1 text-[11px] text-gray-500">Each reveal is audited and logged against your admin account.</p>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      {contact && (
        <div className="mt-2 space-y-1">
          {contact.ownerName && <p>Owner: {contact.ownerName}</p>}
          {contact.ownerPhone && (
            <p className="flex flex-wrap gap-3">
              <a href={`tel:+91${contact.ownerPhone}`} className="text-indigo-600 underline">{contact.ownerPhone}</a>
              <a href={`https://wa.me/91${contact.ownerPhone}`} target="_blank" rel="noreferrer" className="text-emerald-600 underline">WhatsApp</a>
            </p>
          )}
          {contact.ownerEmail && <p><a href={`mailto:${contact.ownerEmail}`} className="text-indigo-600 underline">{contact.ownerEmail}</a></p>}
          {(contact.raiserName || contact.raiserPhone) && (
            <p className="text-gray-700">
              Raised by {contact.raiserName || 'staff'}
              {contact.raiserPhone && <> · <a href={`tel:+91${contact.raiserPhone}`} className="text-indigo-600 underline">{contact.raiserPhone}</a></>}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
