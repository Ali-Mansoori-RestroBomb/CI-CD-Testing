import axiosInstance from './axiosInstance.js';

/**
 * Transfer an open dine-in session from one table to another (free) table.
 * POST /restaurants/:restaurantId/tables/:tableId/transfer-session
 * @param {string} restaurantId
 * @param {string} sourceTableId  — the table currently holding the session
 * @param {string} targetTableId  — the free destination table
 * @returns {Promise<{ ok: boolean, session: object, movedOrders: number }>}
 */
export async function transferTableSession(restaurantId, sourceTableId, targetTableId, { merge = false } = {}) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${sourceTableId}/transfer-session`,
    merge ? { targetTableId, merge: true } : { targetTableId }
  );
  return res.data;
}

/**
 * Preview a transfer's zone re-pricing without committing.
 * POST /restaurants/:restaurantId/tables/:tableId/transfer-preview
 * @returns {Promise<{ zoneChanged:boolean, targetZone:string, oldTotal:number, newTotal:number, changedLines:Array }>}
 */
export async function previewTableTransfer(restaurantId, sourceTableId, targetTableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${sourceTableId}/transfer-preview`,
    { targetTableId }
  );
  return res.data;
}
