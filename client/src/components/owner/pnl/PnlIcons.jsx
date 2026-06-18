function Svg({ className = 'w-6 h-6', children }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function MoneyInIcon(props) { return <Svg {...props}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><rect x="3" y="17" width="18" height="4" rx="1" /></Svg>; }
export function MoneyOutIcon(props) { return <Svg {...props}><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><rect x="3" y="17" width="18" height="4" rx="1" /></Svg>; }
export function StockIcon(props) { return <Svg {...props}><path d="M3 9h18l-1.5 11H4.5z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></Svg>; }
export function StaffIcon(props) { return <Svg {...props}><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 11a3 3 0 1 0 0-6" /><path d="M21 20a5 5 0 0 0-5-5" /></Svg>; }
export function RentIcon(props) { return <Svg {...props}><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /></Svg>; }
export function OtherCostIcon(props) { return <Svg {...props}><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4h8a2 2 0 0 1 1.4.6l8.2 8.2a2 2 0 0 1 0 2.6z" /><circle cx="7.5" cy="7.5" r="1" /></Svg>; }
export function ArrowUpIcon(props) { return <Svg {...props}><path d="M12 19V5" /><path d="m6 11 6-6 6 6" /></Svg>; }
export function ArrowDownIcon(props) { return <Svg {...props}><path d="M12 5v14" /><path d="m6 13 6 6 6-6" /></Svg>; }
