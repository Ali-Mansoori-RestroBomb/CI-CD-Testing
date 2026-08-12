import Link from 'next/link';

/** Green pulse — the brain is running. No call count: no public endpoint exists (spec §6). */
export function BrainChip({ className = '' }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border border-[rgba(184,255,217,.28)] bg-[rgba(184,255,217,.10)] px-3 py-1.5 text-[11.5px] text-done ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-[#6ee7b7] shadow-[0_0_10px_#6ee7b7] motion-safe:animate-pulse" />
      Brain awake
    </span>
  );
}

/** Chotu lives here, not in a banner. Three bars imply voice without claiming it ships. */
export function ChotuChip({ href = '/features/ai-engine', className = '' }) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2 rounded-full border border-[rgba(255,196,107,.30)] bg-[rgba(255,196,107,.10)] px-3 py-1.5 text-[11.5px] text-acting transition-colors hover:bg-[rgba(255,196,107,.18)] ${className}`}
    >
      <span aria-hidden="true" className="flex h-2.5 items-end gap-[1.5px]">
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-1" />
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-2.5 [animation-delay:.15s]" />
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-1.5 [animation-delay:.3s]" />
      </span>
      Chotu · soon
    </Link>
  );
}
