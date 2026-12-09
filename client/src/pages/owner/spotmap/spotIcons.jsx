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
export function StarIcon(p) { return <Svg {...p}><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" fill="currentColor" stroke="none" /></Svg>; }
export function XIcon(p) { return <Svg {...p}><path d="M18 6 6 18M6 6l12 12" /></Svg>; }
export function MergeIcon(p) { return <Svg {...p}><path d="m8 6 4-4 4 4" /><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22" /><path d="m20 22-5-5" /></Svg>; }
export function ArrowRightIcon(p) { return <Svg {...p}><path d="M5 12h14M12 5l7 7-7 7" /></Svg>; }
