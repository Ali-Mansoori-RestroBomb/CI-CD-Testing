const TONES = { accent: 'bg-accent', ink: 'bg-ink', paper: 'bg-paper' };

export default function Waveform({ bars = 24, tone = 'accent', animate = true, className = '' }) {
  return (
    <div aria-hidden className={`flex items-center gap-[3px] h-8 ${className}`}>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className={`${TONES[tone]} ${animate ? 'wave-bar' : ''} w-[3px] rounded-full`}
          style={{ height: `${30 + 60 * Math.abs(Math.sin((i * 2.4) + 1))}%`, animationDelay: `${(i % 8) * 90}ms` }}
        />
      ))}
    </div>
  );
}
