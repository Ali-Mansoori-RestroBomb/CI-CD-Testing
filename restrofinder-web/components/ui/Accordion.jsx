"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
export default function Accordion({ items }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="flex flex-col gap-3">
      {items.map((it, i) => {
        const isOpen = open === i;
        return (
          <div
            key={i}
            className="overflow-hidden rounded-2xl glass transition-colors"
            style={isOpen ? { borderColor: "rgba(199,255,60,0.4)" } : undefined}
          >
            <button
              onClick={() => setOpen(isOpen ? -1 : i)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-lg font-bold text-[var(--color-ink)] cursor-pointer hover:text-[var(--color-lime)]"
            >
              <span>{it.q}</span>
              <ChevronDown
                className={`h-5 w-5 shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180 text-[var(--color-lime)]" : "text-[var(--color-ink-dim)]"}`}
              />
            </button>
            {isOpen && (
              <p className="px-6 pb-6 leading-relaxed text-[var(--color-ink-dim)]">{it.a}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
