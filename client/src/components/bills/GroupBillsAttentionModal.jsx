import { useMemo } from 'react';
import { getGroupBillsAttention, groupBillsApiFor } from '../../api/group.js';
import { AttentionDialog } from './BillsAttentionModal.jsx';

/**
 * Chain-console popup on opening the console: every branch's overdue and
 * due-soon bills, each row naming its branch. Same behaviour as the outlet
 * popup (it is the same dialog); each row pays against ITS branch, with that
 * branch's own today. Snooze is component state only.
 */
export default function GroupBillsAttentionModal({ enabled, canPay = false, canManage = false }) {
  // One bound api per branch, reused across renders.
  const apiFor = useMemo(() => {
    const cache = new Map();
    return (row) => {
      const rid = String(row.restaurantId);
      if (!cache.has(rid)) cache.set(rid, groupBillsApiFor(rid));
      return cache.get(rid);
    };
  }, []);
  return (
    <AttentionDialog
      eligible={!!enabled} fetchRows={getGroupBillsAttention} apiFor={apiFor}
      showBranch mode="chain" canPay={canPay} canManage={canManage}
    />
  );
}
