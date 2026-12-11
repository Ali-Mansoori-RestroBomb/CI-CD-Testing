import { useCallback, useEffect, useMemo, useState } from 'react';
import { freeSpotsOf } from './waitlistSpots.js';
import {
  getWaitlist,
  addWaitlistParty,
  updateWaitlistEntry,
  getSeatingSuggestions,
  getSpots,
} from '../../api/waitlist.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import ChotuStrip from '../../components/chotu/ChotuStrip.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconClock, IconQr } from '../../components/icons/index.jsx';
import axiosInstance from '../../api/axiosInstance.js';

/**
 * Standalone queue page.
 *
 * The waitlist UI has only ever lived inside Table map, which is hidden for cafe —
 * so a cafe on Growth+ carried the feature with no way to reach it. This is the
 * same queue, the same endpoints, without the floor plan a cafe does not have.
 *
 * Staff see EXACT minutes here. The honest band (server/src/utils/waitRange.js) is
 * a guest-facing idea only — a host scheduling the floor needs the real number.
 */
export default function WaitlistPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);

  const [queue, setQueue] = useState([]);
  const [spots, setSpots] = useState([]);
  const [suggestions, setSuggestions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addSize, setAddSize] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  const [seatEntryId, setSeatEntryId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [qrBusy, setQrBusy] = useState(false);

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    getWaitlist(restaurantId)
      .then((rows) => {
        setQueue(Array.isArray(rows) ? rows : []);
        setError('');
      })
      .catch(() => setError('Failed to load the waitlist.'))
      .finally(() => setLoading(false));

    getSpots(restaurantId)
      .then((rows) => setSpots(Array.isArray(rows) ? rows : rows?.tables || []))
      .catch(() => setSpots([]));

    // Hints are a bonus; the queue is the job. A failure here must never blank
    // the list the host is working from.
    getSeatingSuggestions(restaurantId)
      .then(setSuggestions)
      .catch(() => setSuggestions(null));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  // #322 Bug 7: was `!s.isOccupied`, a property no payload has ever set — so
  // every active table listed as free, occupied ones included. See waitlistSpots.js.
  const freeSpots = useMemo(
    () => freeSpotsOf(spots),
    [spots]
  );

  const seatNow = suggestions?.seatNow ?? [];
  const overdue = suggestions?.overdue ?? [];

  function handleAdd(e) {
    e.preventDefault();
    setAddBusy(true);
    const body = { guestName: addName.trim() || undefined };
    if (addSize.trim()) body.partySize = Math.max(1, parseInt(addSize, 10) || 1);
    if (addPhone.trim()) body.phone = addPhone.trim();

    addWaitlistParty(restaurantId, body)
      .then(() => {
        setAddName(''); setAddSize(''); setAddPhone(''); setAddOpen(false);
        load();
      })
      .catch(() => setError('Failed to add the party.'))
      .finally(() => setAddBusy(false));
  }

  function handleUpdate(entryId, body) {
    setBusyId(entryId);
    updateWaitlistEntry(restaurantId, entryId, body)
      .then(() => { setSeatEntryId(null); load(); })
      .catch(() => setError('Failed to update the waitlist.'))
      .finally(() => setBusyId(null));
  }

  function handleQr() {
    setQrBusy(true);
    axiosInstance
      .get(`/restaurants/${restaurantId}/tables/waitlist-qr-pdf`, { responseType: 'blob' })
      .then((res) => {
        const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
        const link = document.createElement('a');
        link.href = url;
        link.download =
          res.headers['content-disposition']?.match(/filename="?([^"]+)"?/)?.[1] || 'waitlist-counter-qr.pdf';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      })
      .catch(() => setError('Failed to download the counter QR.'))
      .finally(() => setQrBusy(false));
  }

  const spotLabel = (s) => s.label || `S${s.tableNumber}`;

  return (
    <div>
      <PageHeader
        title="Waitlist"
        description="Parties waiting for a spot. Guests can also add themselves by scanning the counter QR."
        actions={
          <>
            <Button variant="secondary" size="sm" loading={qrBusy} onClick={handleQr}>
              <IconQr className="mr-1.5 h-4 w-4" />
              Counter QR
            </Button>
            <Button size="sm" onClick={() => setAddOpen((v) => !v)}>Add party</Button>
          </>
        }
      />

      <ChotuStrip screen="tables" />

      {error && <Alert variant="error" className="mb-4" onClose={() => setError('')}>{error}</Alert>}

      {(seatNow.length > 0 || overdue.length > 0) && (
        <Card className="mb-4 p-4">
          <h2 className="mb-2 text-sm font-semibold text-gray-900">Suggestions</h2>
          <ul className="space-y-2">
            {seatNow.map((s) => (
              <li key={`seat-${s.entry?._id}`} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="success">Seat now</Badge>
                <span className="font-medium text-gray-900">{s.entry?.guestName || 'Walk-in'}</span>
                <span className="text-gray-500">
                  ({s.entry?.partySize ?? 1}) fits {s.table?.label || s.table?.tableNumber}
                </span>
                <Button
                  size="sm"
                  loading={busyId === s.entry?._id}
                  onClick={() => handleUpdate(s.entry._id, { status: 'seated', tableId: s.table._id })}
                >
                  Seat
                </Button>
              </li>
            ))}
            {overdue.map((o) => (
              <li key={`over-${o.entry?._id}`} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="warning">Overdue</Badge>
                <span className="font-medium text-gray-900">{o.entry?.guestName || 'Walk-in'}</span>
                <span className="text-gray-500">
                  waiting {o.entry?.waitMinutes} min, quoted {o.quotedWaitMinutes} min
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {addOpen && (
        <Card className="mb-4 p-4">
          <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[10rem] flex-1">
              <Input label="Name" name="guestName" value={addName} onChange={(e) => setAddName(e.target.value)} />
            </div>
            <div className="w-28">
              <Input label="Party size" name="partySize" type="number" min={1} value={addSize} onChange={(e) => setAddSize(e.target.value)} />
            </div>
            <div className="w-44">
              <Input label="Phone" name="phone" type="tel" value={addPhone} onChange={(e) => setAddPhone(e.target.value)} />
            </div>
            <Button type="submit" loading={addBusy}>Add</Button>
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>Close</Button>
          </form>
          <p className="mt-2 text-xs text-gray-500">
            A phone number lets us message the guest the moment their spot is ready.
          </p>
        </Card>
      )}

      {loading && <SkeletonCard />}

      {!loading && queue.length === 0 && (
        <EmptyState
          icon={<IconClock className="h-8 w-8" />}
          title="Nobody waiting"
          description="Add a party at the counter, or let guests scan the QR to add themselves."
          action={<Button onClick={() => setAddOpen(true)}>Add party</Button>}
        />
      )}

      {!loading && queue.length > 0 && (
        <Card className="p-2">
          <ul className="divide-y divide-gray-100">
            {queue.map((entry) => (
              <li key={entry._id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-400">#{entry.position}</span>
                    <span className="truncate font-medium text-gray-900">{entry.guestName || 'Walk-in'}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-gray-500">
                    {entry.partySize ?? 1} {(entry.partySize ?? 1) === 1 ? 'guest' : 'guests'}
                    {entry.phone ? ` · ${entry.phone}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="whitespace-nowrap text-sm text-gray-500">
                    ~{entry.estimatedWaitMinutes ?? 0} min
                  </span>
                  <Button size="sm" loading={busyId === entry._id} onClick={() => setSeatEntryId(entry._id)}>
                    Seat
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={busyId === entry._id}
                    onClick={() => handleUpdate(entry._id, { status: 'cancelled' })}
                  >
                    Cancel
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {seatEntryId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-sm flex-col rounded-xl bg-white p-4 shadow-xl">
            <h2 className="mb-1 text-lg font-semibold text-gray-900">Choose a spot</h2>
            <p className="mb-3 text-sm text-gray-500">Only free spots are shown.</p>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {freeSpots.length === 0 ? (
                <p className="py-6 text-center text-sm text-gray-500">Every spot is occupied right now.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {freeSpots.map((s) => (
                    <Button
                      key={s._id}
                      variant="secondary"
                      loading={busyId === seatEntryId}
                      onClick={() => handleUpdate(seatEntryId, { status: 'seated', tableId: s._id })}
                    >
                      {spotLabel(s)}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <Button variant="ghost" className="mt-3" onClick={() => setSeatEntryId(null)}>Close</Button>
          </div>
        </div>
      )}
    </div>
  );
}
