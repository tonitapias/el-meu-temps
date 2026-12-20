// src/components/DetailButton.tsx
// El botó que obre un detall gran: tota l'amplada, el to índigo del botó Radar, una miniatura de 48×34 que diu què hi ha
// a dins, el títol, una línia de sota i la fletxa. Va néixer a «Compara els models» (Previsió, 04/12/2026); el fan servir
// també «Hora a hora · AROME HD» (peu de l'evolució horària d'Ara) i «Tot el detall» (Més enllà del teu cel, a Cel), perquè
// les tres portes a un detall gran es reconeguin igual. Abans aquestes dues eren un enllaç de text cian a la dreta del peu.
// El to verd (`tone="emerald"`) és el del botó Vent de la barra: el fa servir «Mapa de vent», al detall del vent, que obre
// el mateix mapa (20/12/2026).
import React, { useId } from 'react';
import { ChevronRight } from 'lucide-react';

interface DetailButtonProps {
  /** El nom del botó (també per als lectors de pantalla). */
  title: string;
  /** El títol tal com es veu, si cal marcar-hi un tros que no es parteixi (p. ex. el nom del model). */
  titleNode?: React.ReactNode;
  /** La línia de sota: què hi ha a dins o d'on surt. */
  sub?: React.ReactNode;
  /** Miniatura de 48×34 (sense aria). Per sota de 360 px no surt: en francès el text ocupava cinc línies. */
  thumb?: React.ReactNode;
  onClick: () => void;
  className?: string;
  /** Índigo (el del Radar, per defecte) o verd (el del Vent). */
  tone?: 'indigo' | 'emerald';
}

const TONES = {
  indigo: {
    button: 'border-indigo-500/[0.35] bg-indigo-500/[0.12] hover:bg-indigo-500/20 focus-visible:ring-indigo-400/70',
    title: 'text-indigo-50',
    sub: 'text-indigo-300',
  },
  emerald: {
    button: 'border-emerald-500/[0.35] bg-emerald-500/[0.12] hover:bg-emerald-500/20 focus-visible:ring-emerald-400/70',
    title: 'text-emerald-50',
    sub: 'text-emerald-300',
  },
} as const;

export const DetailButton: React.FC<DetailButtonProps> = ({ title, titleNode, sub, thumb, onClick, className = '', tone = 'indigo' }) => {
  const subId = useId();
  const css = TONES[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={title}
      aria-describedby={sub ? subId : undefined}
      className={`flex min-h-[58px] w-full items-center gap-3 rounded-2xl border py-2 pr-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 ${css.button} ${thumb ? 'pl-3.5 min-[360px]:pl-2.5' : 'pl-3.5'} ${className}`}
    >
      {thumb && (
        <span aria-hidden="true" className="hidden shrink-0 overflow-hidden rounded-[9px] bg-[#05070d]/60 min-[360px]:block">
          {thumb}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-[15px] font-semibold ${css.title}`}>{titleNode ?? title}</span>
        {sub && <span id={subId} className={`text-xs ${css.sub}`}>{sub}</span>}
      </span>
      <ChevronRight className={`h-[18px] w-[18px] shrink-0 ${css.sub}`} aria-hidden="true" />
    </button>
  );
};

const THUMB_GREY = '#7c879a';

/** «Compara els models»: dues línies grises discontínues (els globals) i la de l'HD, del color de la diferència. */
export const ChartsThumb: React.FC<{ accent: string }> = ({ accent }) => (
  <svg width="48" height="34" viewBox="0 0 48 34" className="block">
    <path d="M5 21 L13 18 L21 20 L29 15 L37 17 L43 13" stroke={THUMB_GREY} strokeWidth="1.2" strokeDasharray="3 2" fill="none" />
    <path d="M5 25 L13 23 L21 24 L29 20 L37 22 L43 19" stroke={THUMB_GREY} strokeWidth="1.2" strokeDasharray="1 2" fill="none" />
    <path d="M5 18 L13 12 L21 14 L29 8 L37 10 L43 6" stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * «Hora a hora»: les targetes de l'evolució horària en petit. La primera, en cian com la de l'hora d'ara; un punt per a la
 * temperatura de cada hora i, a dues, la barreta de la pluja.
 */
export const HoursThumb: React.FC = () => {
  const temps = [13, 11, 12, 15, 17];
  return (
    <svg width="48" height="34" viewBox="0 0 48 34" className="block">
      {temps.map((cy, i) => {
        const x = 5 + i * 8.5;
        const now = i === 0;
        return (
          <g key={i}>
            <rect x={x} y="5" width="6" height="24" rx="2" fill="none" stroke={now ? '#22d3ee' : THUMB_GREY} strokeOpacity={now ? 0.9 : 0.55} />
            <circle cx={x + 3} cy={cy} r="1.6" fill={now ? '#67e8f9' : '#e2e8f0'} />
            {(i === 2 || i === 3) && <rect x={x + 1} y="24.5" width="4" height="1.6" rx="0.8" fill="#22d3ee" />}
          </g>
        );
      })}
    </svg>
  );
};

/** «Tot el detall» d'Extrems del planeta: el globus de la capçalera amb tres rècords (calor, fred i vent). */
export const PlanetThumb: React.FC = () => (
  <svg width="48" height="34" viewBox="0 0 48 34" className="block" fill="none">
    <circle cx="24" cy="17" r="12.5" stroke={THUMB_GREY} strokeWidth="1.2" />
    <ellipse cx="24" cy="17" rx="12.5" ry="4.5" stroke={THUMB_GREY} strokeWidth="1" strokeOpacity="0.7" />
    <ellipse cx="24" cy="17" rx="5.5" ry="12.5" stroke={THUMB_GREY} strokeWidth="1" strokeOpacity="0.7" />
    <circle cx="30.5" cy="21.5" r="2.4" fill="#fb923c" stroke="#05070d" strokeWidth="1" />
    <circle cx="19.5" cy="8.5" r="2.4" fill="#7dd3fc" stroke="#05070d" strokeWidth="1" />
    <circle cx="15" cy="20" r="2.4" fill="#a5b4fc" stroke="#05070d" strokeWidth="1" />
  </svg>
);
