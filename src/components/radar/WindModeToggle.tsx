// src/components/radar/WindModeToggle.tsx
// Què es veu al mapa de vent: el vent mitjà a 10 m, les ratxes o el corrent en jet. Amb les ratxes, les partícules
// continuen amb el vent (per on bufa) i el canvi és només de colors, amb la mateixa escala per poder comparar l'un i
// l'altre; amb el jet, colors i partícules són el vent a 250 hPa, amb una escala pròpia.
import { useTranslation } from '../../i18n';
import type { WindColorMode } from '../../utils/windField';

interface WindModeToggleProps {
  mode: WindColorMode;
  onChange: (mode: WindColorMode) => void;
}

export function WindModeToggle({ mode, onChange }: WindModeToggleProps) {
  const { t } = useTranslation();
  const options: ReadonlyArray<{ value: WindColorMode; label: string }> = [
    { value: 'wind', label: t('windModeWind', 'Vent') },
    { value: 'gusts', label: t('windModeGusts', 'Ratxes') },
    { value: 'jet', label: t('windModeJet', 'Jet') }
  ];
  return (
    <div
      role="group"
      aria-label={t('windModeLabel', 'Què mostren els colors')}
      data-testid="wind-mode"
      className="pointer-events-auto flex gap-1 p-1 rounded-2xl bg-[#050810]/85 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
    >
      {options.map((o) => {
        const on = o.value === mode;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => { if (!on) onChange(o.value); }}
            className={`min-h-[40px] min-w-[64px] px-3 rounded-xl font-mono font-black text-[11px] uppercase tracking-[0.12em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80 ${on ? 'bg-emerald-500 text-black' : 'text-slate-300 hover:text-emerald-300 hover:bg-white/[0.06]'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
