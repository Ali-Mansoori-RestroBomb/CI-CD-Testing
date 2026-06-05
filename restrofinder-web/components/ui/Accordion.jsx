"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
export default function Accordion({ items }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="divide-y divide-[var(--color-border)] rounded-2xl border border-[var(--color-border)] bg-white">
      {items.map((it, i) => (
        <div key={i}>
          <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}
            className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-lg font-medium text-[var(--color-primary)] cursor-pointer">
            <span>{it.q}</span>
            <ChevronDown className={`h-5 w-5 shrink-0 transition-transform duration-200 ${open === i ? "rotate-180" : ""}`} />
          </button>
          {open === i && <p className="px-6 pb-6 text-[var(--color-secondary)] leading-relaxed">{it.a}</p>}
        </div>
      ))}
    </div>
  );
}
