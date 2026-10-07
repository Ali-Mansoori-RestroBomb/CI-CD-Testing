import PurchasesView from '../../../pages/owner/expenses/purchases/PurchasesView.jsx';
import { getChainPurchases } from '../../../api/supplierCredit.js';

/** Chain purchases across outlets. Has its own date filter (ignores the Finance range bar). */
export default function PurchasesTab() {
  return <PurchasesView load={getChainPurchases} showBranch title="Chain purchases" />;
}
