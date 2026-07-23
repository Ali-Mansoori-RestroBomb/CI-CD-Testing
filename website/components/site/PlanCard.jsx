import Button from './Button';
import { IconCheck } from './icons';

export default function PlanCard({ plan }) {
  const { key, name, priceLine, badge, story, bullets, cta, highlight } = plan;
  return (
    <div
      className={`relative flex h-full flex-col rounded-2xl border bg-paper-raised p-8 ${
        highlight ? 'border-accent ring-2 ring-accent shadow-xl' : 'border-line'
      }`}
    >
      {badge && (
        <span className="absolute -top-3 right-6 rounded-full bg-accent px-3 py-1 text-xs font-bold uppercase tracking-wide text-ink">
          {badge}
        </span>
      )}
      <h3 className="font-heading text-2xl font-bold text-ink">{name}</h3>
      <p className="mt-2 text-3xl font-bold text-ink tabular-nums">{priceLine}</p>
      <p className="mt-3 text-ink-faint">{story}</p>
      <ul className="mt-6 flex-1 space-y-3">
        {bullets.map((b) => (
          <li key={b} className="flex items-start gap-3 text-ink-soft">
            <IconCheck width={18} height={18} className="mt-0.5 shrink-0 text-accent-strong" />
            <span>{b}</span>
          </li>
        ))}
      </ul>
      <Button href="/book-demo" track={`plan_${key}`} className="mt-8 w-full">{cta}</Button>
    </div>
  );
}
