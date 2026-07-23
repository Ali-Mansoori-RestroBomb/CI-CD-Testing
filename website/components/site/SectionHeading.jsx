export default function SectionHeading({ eyebrow, title, sub, align = 'center' }) {
  const alignCls = align === 'center' ? 'text-center mx-auto' : 'text-left';
  return (
    <div className={`max-w-2xl ${alignCls} mb-12 md:mb-16`}>
      {eyebrow && <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-accent-strong">{eyebrow}</p>}
      <h2 className="font-heading text-3xl md:text-5xl font-bold text-ink tracking-tight">{title}</h2>
      {sub && <p className="mt-4 text-lg text-ink-faint">{sub}</p>}
    </div>
  );
}
