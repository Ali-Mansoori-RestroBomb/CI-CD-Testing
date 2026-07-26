/**
 * Mock product UI panels — lightweight stylised "screenshots" of the real app,
 * rendered as HTML/CSS so they stay crisp and feel live. Used by the rotating
 * hero panel and the feature slider. Each is a self-contained card on white.
 * Swap any of these for a real <img> screenshot later without touching callers.
 */
import { IconMic, IconCheck } from './icons';

function Chrome({ label, children }) {
  return (
    <div className="w-full rounded-2xl border border-line bg-paper-raised shadow-[0_20px_60px_-20px_rgba(20,20,15,0.25)] overflow-hidden">
      <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-line" />
        <span className="h-2.5 w-2.5 rounded-full bg-line" />
        <span className="h-2.5 w-2.5 rounded-full bg-line" />
        <span className="ml-3 text-xs font-medium text-ink-faint">{label}</span>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Row({ name, meta, val, accent }) {
  return (
    <div className="flex items-center justify-between rounded-lg px-3 py-2.5 text-sm" style={accent ? { background: 'rgba(240,169,44,0.10)' } : undefined}>
      <span className="text-ink">{name}</span>
      {meta && <span className="text-xs text-ink-faint">{meta}</span>}
      {val && <span className="tabular-nums font-medium text-ink">{val}</span>}
    </div>
  );
}

export function PosPanel() {
  return (
    <Chrome label="Fast POS — counter billing">
      <div className="space-y-1">
        <Row name="Cutting Chai ×2" val="₹60" />
        <Row name="Vada Pav ×1" val="₹35" accent />
        <Row name="Masala Dosa ×1" val="₹110" />
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
        <span className="text-sm font-semibold text-ink">Total</span>
        <span className="tabular-nums text-lg font-bold text-ink">₹205</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {['Cash', 'UPI', 'Card'].map((m, i) => (
          <span key={m} className={`rounded-lg py-2 text-center text-xs font-medium ${i === 1 ? 'bg-ink text-paper' : 'bg-paper-soft text-ink-soft'}`}>{m}</span>
        ))}
      </div>
    </Chrome>
  );
}

export function QrPanel() {
  return (
    <Chrome label="Guest phone — scan & order">
      <div className="space-y-2">
        {[
          { n: 'Paneer Tikka', p: '₹240' },
          { n: 'Butter Naan ×2', p: '₹90' },
          { n: 'Dal Makhani', p: '₹180' },
        ].map((it) => (
          <div key={it.n} className="flex items-center gap-3 rounded-lg border border-line p-2">
            <span className="h-9 w-9 shrink-0 rounded-md bg-paper-soft" />
            <span className="flex-1 text-sm text-ink">{it.n}</span>
            <span className="text-sm tabular-nums text-ink-faint">{it.p}</span>
            <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-ink">Add</span>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-lg bg-ink py-2.5 text-center text-sm font-semibold text-paper">Place order · Table 6</div>
    </Chrome>
  );
}

export function KdsPanel() {
  return (
    <Chrome label="Kitchen display">
      <div className="grid grid-cols-2 gap-3">
        {[
          { t: 'T4', items: ['2× Chai', '1× Vada Pav'], m: '2m' },
          { t: 'T7', items: ['1× Dosa', '1× Filter Coffee'], m: '4m' },
        ].map((tk) => (
          <div key={tk.t} className="rounded-lg border border-line p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">{tk.t}</span>
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent-strong">{tk.m}</span>
            </div>
            <ul className="mt-2 space-y-1">
              {tk.items.map((i) => <li key={i} className="text-sm text-ink-soft">{i}</li>)}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-lg bg-green-500/10 px-3 py-2 text-sm font-medium text-green-700">
        <IconCheck width={16} height={16} /> T2 marked ready
      </div>
    </Chrome>
  );
}

export function InventoryPanel() {
  return (
    <Chrome label="Live inventory">
      <div className="space-y-1">
        <Row name="Paneer" meta="1.2 kg left" val="OK" />
        <Row name="Milk" meta="4 L left" val="OK" />
        <Row name="Tomato" meta="0 kg left" val="86'd" accent />
      </div>
      <div className="mt-3 rounded-lg border border-dashed border-accent/50 bg-accent/5 p-3 text-xs text-ink-soft">
        <span className="font-semibold text-ink">Paneer Tikka</span> auto-turned off — tomato ran out.
      </div>
    </Chrome>
  );
}

export function AiPanel() {
  return (
    <Chrome label="Ask your restaurant">
      <div className="space-y-3">
        <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-paper-soft px-3 py-2 text-sm text-ink">
          What were my dead hours today?
        </div>
        <div className="max-w-[90%] rounded-2xl rounded-bl-sm bg-ink px-3 py-2 text-sm text-paper">
          3–5pm was slow (₹1,240 vs ₹4,900 avg). Push a chai + snack combo next week.
        </div>
      </div>
    </Chrome>
  );
}

export function VoicePanel() {
  return (
    <Chrome label="Voice ordering · coming soon">
      <div className="flex items-center gap-2 self-end rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-paper">
        <IconMic width={16} height={16} className="shrink-0 text-accent" />
        <span className="text-sm">Chotu, do chai aur ek vada pav — table 4</span>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-widest text-ink-faint">Listening</span>
        <div className="flex items-end gap-[3px] h-5">
          {Array.from({ length: 16 }, (_, i) => (
            <span key={i} className="wave-bar w-[3px] rounded-full bg-accent" style={{ height: `${30 + 60 * Math.abs(Math.sin(i + 1))}%`, animationDelay: `${(i % 8) * 90}ms` }} />
          ))}
        </div>
      </div>
      <div className="mt-3 space-y-1">
        <Row name="Cutting Chai ×2" val="₹60" />
        <Row name="Vada Pav ×1" val="₹35" accent />
      </div>
    </Chrome>
  );
}

export const PANELS = {
  pos: PosPanel,
  qr: QrPanel,
  kds: KdsPanel,
  inventory: InventoryPanel,
  ai: AiPanel,
  voice: VoicePanel,
};
