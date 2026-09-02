import Link from 'next/link';
import { IconArrowRight } from './icons';

export default function SegmentCard({ title, pains, href }) {
  return (
    <Link
      href={href}
      className="glass group flex h-full flex-col rounded-2xl p-8 transition-shadow hover:shadow-xl"
    >
      <h3 className="font-heading text-2xl font-bold text-hi">{title}</h3>
      <p className="mt-2 text-sm font-semibold uppercase tracking-widest text-low">Sound familiar?</p>
      <ul className="mt-4 flex-1 space-y-3">
        {pains.map((p) => (
          <li key={p} className="flex items-start gap-3 text-mid">
            <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ember" />
            <span>{p}</span>
          </li>
        ))}
      </ul>
      <span className="mt-8 inline-flex items-center gap-2 font-semibold text-ember">
        See how it works
        <IconArrowRight width={18} height={18} className="transition-transform group-hover:translate-x-1" />
      </span>
    </Link>
  );
}
