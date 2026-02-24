import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { IconTable } from '../../components/icons/index.jsx';

export default function RoomsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const hasRoomService = restaurant && hasPlanFeature(restaurant, 'roomService');
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createRoomNumber, setCreateRoomNumber] = useState('');
  const [createLabel, setCreateLabel] = useState('');
  const [createCapacity, setCreateCapacity] = useState(2);
  const [createFloorOrWing, setCreateFloorOrWing] = useState('');
  const [createSaving, setCreateSaving] = useState(false);
  const [printingId, setPrintingId] = useState(null);

  const fetchRooms = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/room-service/rooms`)
      .then(({ data }) => setRooms(Array.isArray(data) ? data : []))
      .catch(() => setError('Failed to load rooms'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    if (hasRoomService) fetchRooms();
    else setLoading(false);
  }, [hasRoomService, fetchRooms]);

  const handleCreateRoom = (e) => {
    e.preventDefault();
    const num = Number(createRoomNumber);
    if (!restaurantId || !Number.isInteger(num) || num < 1) {
      setError('Enter a valid room number (positive integer)');
      return;
    }
    setError('');
    setCreateSaving(true);
    axios
      .post(`/restaurants/${restaurantId}/room-service/rooms`, {
        tableNumber: num,
        label: createLabel.trim() || undefined,
        capacity: Math.max(1, Math.min(99, Number(createCapacity) || 2)),
        floorOrWing: createFloorOrWing.trim() || undefined,
      })
      .then(({ data }) => {
        setRooms((prev) => [...prev, data]);
        setCreateOpen(false);
        setCreateRoomNumber('');
        setCreateLabel('');
        setCreateCapacity(2);
        setCreateFloorOrWing('');
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to create room'))
      .finally(() => setCreateSaving(false));
  };

  const handlePrintQr = (room) => {
    if (!restaurantId) return;
    setPrintingId(room._id);
    axios
      .get(`/restaurants/${restaurantId}/tables/${room._id}/qr-pdf`, { responseType: 'blob' })
      .then(({ data }) => {
        const blob = new Blob([data], { type: 'application/pdf' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `room-${room.tableNumber}-qr.pdf`;
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch(() => setError('Failed to download QR PDF'))
      .finally(() => setPrintingId(null));
  };

  if (!hasRoomService && !loading) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Rooms" description="Manage hotel rooms for room service ordering." />
        <Alert variant="warning" className="mb-6">
          Room service is available on Growth plan and above. Upgrade to add rooms and let guests order from their room.
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Rooms"
        description="Add rooms for room service. Guests scan the room QR to place orders (captain approval required)."
        actions={
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            Add room
          </Button>
        }
      />

      {error && (
        <Alert variant="error" onDismiss={() => setError('')} className="mb-4">
          {error}
        </Alert>
      )}

      {createOpen && (
        <form
          onSubmit={handleCreateRoom}
          className="mb-6 rounded-xl border border-gray-200 bg-gray-50 p-4 shadow-sm"
        >
          <h3 className="mb-3 text-sm font-semibold text-gray-700">New room</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Room number"
              type="number"
              min={1}
              value={createRoomNumber}
              onChange={(e) => setCreateRoomNumber(e.target.value)}
              placeholder="e.g. 101"
              required
            />
            <Input
              label="Label (optional)"
              value={createLabel}
              onChange={(e) => setCreateLabel(e.target.value)}
              placeholder="e.g. Deluxe"
            />
            <Input
              label="Capacity"
              type="number"
              min={1}
              max={99}
              value={createCapacity}
              onChange={(e) => setCreateCapacity(Number(e.target.value) || 2)}
            />
            <Input
              label="Floor / wing (optional)"
              value={createFloorOrWing}
              onChange={(e) => setCreateFloorOrWing(e.target.value)}
              placeholder="e.g. Floor 3, East Wing"
            />
          </div>
          <div className="mt-3 flex gap-2">
            <Button type="submit" loading={createSaving} disabled={!createRoomNumber.trim()}>
              Create room
            </Button>
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : rooms.length === 0 ? (
        <EmptyState
          icon={<IconTable className="h-12 w-12 text-gray-400" />}
          title="No rooms yet"
          description="Add a room to enable room service ordering. Guests will scan the room QR and place orders; a captain must approve before the order goes to the kitchen."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              Add room
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {rooms.map((room) => (
            <li
              key={room._id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-card"
            >
              <div>
                <span className="text-lg font-semibold text-gray-900">Room {room.tableNumber}</span>
                {room.label && <span className="ml-2 text-gray-600">{room.label}</span>}
                {room.floorOrWing && (
                  <span className="ml-2 text-sm text-gray-500">{room.floorOrWing}</span>
                )}
                <span className="ml-2 text-sm text-gray-500">· {room.capacity ?? 2} guests</span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={printingId === room._id}
                onClick={() => handlePrintQr(room)}
              >
                Print QR
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
