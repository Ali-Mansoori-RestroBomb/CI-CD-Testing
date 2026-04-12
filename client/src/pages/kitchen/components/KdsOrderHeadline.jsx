import { kdsCounterDisplay } from '../kitchenUtils.js';

export default function KdsOrderHeadline({ order, primaryClassName, secondaryClassName }) {
  const cd = kdsCounterDisplay(order);
  const sc = secondaryClassName || 'font-mono text-[10px] font-normal text-gray-500 leading-tight';
  if (!cd) {
    return <span className={primaryClassName}>{order?.orderNumber}</span>;
  }
  return (
    <span className="inline-flex flex-col items-start gap-0">
      <span className={primaryClassName}>#{cd.primary}</span>
      {cd.secondary && <span className={sc}>ORD {cd.secondary}</span>}
    </span>
  );
}
