import axios from '../../../api/axiosInstance.js';

export default function useKitchenActions({ restaurantId, fetchOrders, setError }) {
  const updateStatus = (orderId, status) => {
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const markWaveDone = (orderId, courseOrder) => {
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/wave-done`, { courseOrder })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Wave done failed'));
  };

  const markBatchDone = async (orderIds, courseOrder) => {
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/orders/wave-done-batch`, { orderIds, courseOrder });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Batch done failed');
    }
  };

  const markCafeItemsDone = async (entries) => {
    if (!entries?.length) return;
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/orders/mark-cafe-items-done`, {
        entries: entries.map((e) => ({ orderId: e.orderId, itemIndex: e.itemIndex, quantity: e.quantity })),
      });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Mark done failed');
    }
  };

  const assignRider = (orderId, riderId) => {
    if (!riderId) return;
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch(() => setError('Assign failed'));
  };

  const kitchenReject = async (orderId, reason) => {
    setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/kitchen-reject`, { reason });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Reject failed');
    }
  };

  const bulkStart = async (orderIds) => {
    setError('');
    try {
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/bulk-status`, {
        orderIds,
        status: 'preparing',
      });
      fetchOrders();
      if (data.failed > 0) {
        setError(`${data.updated} started, ${data.failed} failed`);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Bulk start failed');
    }
  };

  return { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider, kitchenReject, bulkStart };
}
