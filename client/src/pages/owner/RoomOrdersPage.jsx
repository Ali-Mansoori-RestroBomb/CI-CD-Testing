import OrdersPage from './OrdersPage.jsx';
import { ROOM_ORDERS_STATUS_OPTIONS } from './OrdersPage.jsx';

export default function RoomOrdersPage() {
  return (
    <OrdersPage
      tableType="room"
      statusOptions={ROOM_ORDERS_STATUS_OPTIONS}
      title="Room orders"
      description="View and manage room service orders. Pending orders await captain approval."
    />
  );
}
