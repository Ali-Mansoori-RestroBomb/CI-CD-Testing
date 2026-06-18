function Svg({ className = 'w-5 h-5', children }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

export function PlusIcon(p) { return <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>; }
export function MinusIcon(p) { return <Svg {...p}><path d="M5 12h14" /></Svg>; }
export function CheckIcon(p) { return <Svg {...p}><path d="M20 6 9 17l-5-5" /></Svg>; }
export function ReceiptIcon(p) { return <Svg {...p}><path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" /><path d="M9 7h6M9 11h6" /></Svg>; }
export function ClockIcon(p) { return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>; }
export function SearchIcon(p) { return <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4-4" /></Svg>; }
export function ParkIcon(p) { return <Svg {...p}><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></Svg>; }
export function CashIcon(p) { return <Svg {...p}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></Svg>; }
