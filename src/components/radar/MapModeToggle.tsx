// src/components/radar/MapModeToggle.tsx
// El selector que sura a sobre de la barra de temps, a la dreta: «Vent · Ratxes · Jet» al mapa de vent (WindModeToggle) i
// «Radar · 6 dies» o «2 h · 24 h · 6 dies» amb un satèl·lit (MapSpanToggle). El color, el del mapa: verd el vent, cian el radar.
interface MapModeToggleProps<T extends string> {
  /** `title`: què s'hi veu, si el nom és curt. */
  options: ReadonlyArray<{ value: T; label: string; title?: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  accent: 'emerald' | 'cyan';
  testId: string;
}

const ACCENT = {
  emerald: { on: 'bg-emerald-500 text-black', off: 'text-slate-300 hover:text-emerald-300 hover:bg-white/[0.06]', ring: 'focus-visible:ring-emerald-400/80' },
  cyan: { on: 'bg-cyan-400 text-black', off: 'text-slate-300 hover:text-cyan-300 hover:bg-white/[0.06]', ring: 'focus-visible:ring-cyan-400/80' }
} as const;

export function MapModeToggle<T extends string>({ options, value, onChange, label, accent, testId }: MapModeToggleProps<T>) {
  const colors = ACCENT[accent];
  return (
    <div
      role="group"
      aria-label={label}
      data-testid={testId}
      className="pointer-events-auto flex gap-1 p-1 rounded-2xl bg-[#050810]/85 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            title={o.title}
            onClick={() => { if (!on) onChange(o.value); }}
            className={`min-h-[40px] min-w-[64px] px-3 rounded-xl font-mono font-black text-[11px] uppercase tracking-[0.12em] transition-colors focus-visible:outline-none focus-visible:ring-2 ${colors.ring} ${on ? colors.on : colors.off}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
