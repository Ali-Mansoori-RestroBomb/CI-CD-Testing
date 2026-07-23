import { IconChevron } from './icons';

export default function Faq({ items }) {
  return (
    <div className="mx-auto max-w-3xl divide-y divide-line border-y border-line">
      {items.map((it) => (
        <details key={it.q} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-ink">
            <span>{it.q}</span>
            <IconChevron width={20} height={20} className="shrink-0 text-ink-faint transition-transform group-open:rotate-180" />
          </summary>
          <p className="mt-3 text-ink-faint">{it.a}</p>
        </details>
      ))}
    </div>
  );
}
