export default function SectionHeading({ eyebrow, title, sub, align = 'center' }) {
  const alignCls = align === 'center' ? 'text-center mx-auto' : 'text-left';
  return (
    <div className={`max-w-2xl ${alignCls} mb-12 md:mb-16`}>
      {eyebrow && <p className="mb-4 text-sm font-medium uppercase tracking-widest text-ink-faint">{eyebrow}</p>}
      <h2 className="font-serif text-4xl md:text-5xl lg:text-6xl font-normal leading-[1.05] tracking-[-0.01em] text-ink">{title}</h2>
      {sub && <p className="mt-5 text-lg text-ink-faint">{sub}</p>}
    </div>
  );
}
