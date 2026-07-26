import Link from 'next/link';
import { SITE } from '../../data/site';
import { IconArrowRight } from './icons';

export default function AnnouncementBar() {
  const a = SITE.announcement;
  if (!a?.text) return null;
  return (
    <div className="w-full bg-paper-soft border-b border-line">
      <Link
        href={a.href || '#'}
        className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-2.5 text-center text-sm text-ink-soft hover:text-ink transition-colors"
      >
        {a.badge && (
          <span className="rounded-full bg-ink px-2 py-0.5 text-xs font-semibold text-paper">{a.badge}</span>
        )}
        <span>{a.text}</span>
        <IconArrowRight width={15} height={15} className="text-ink-faint" />
      </Link>
    </div>
  );
}
