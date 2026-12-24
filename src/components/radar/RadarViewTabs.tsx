// src/components/radar/RadarViewTabs.tsx
// Les dues pestanyes del mapa: Radar (el que passa ara) i Vent (la previsió). Cada una porta una miniatura del seu mapa
// (com la del Radar a la barra de pestanyes de l'app), el nom i de quan és el que s'hi veu: «En directe» o «Previsió 6
// dies». És la diferència que importa, i abans només sortia en una insígnia del títol. És una etiqueta fixa: no diu si
// plou («Pluja ara» semblava que ho afirmés). Són pestanyes de veritat: el lector de pantalla diu quina
// és la triada, i amb les fletxes es passa de l'una a l'altra.
// Des del 20/12/2026 Radar i Vent tenen cadascun el seu botó a la barra de l'app, i el modal s'obre en el mapa triat: les
// pestanyes només surten per sota de 360 px, on el botó Vent no cap a la barra. A partir d'aquí, la capçalera porta el
// nom del mapa obert (RadarViewTitle), amb la mateixa miniatura i la mateixa línia de quan és.
import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from '../../i18n';
import type { RadarMapView } from '../RadarMap';
import type { MapSpan } from './MapSpanToggle';

interface RadarViewTabsProps {
  view: RadarMapView;
  onChange: (view: RadarMapView) => void;
  /** Id de la zona del mapa (role="tabpanel"), per a aria-controls. */
  panelId: string;
  /** Prefix dels ids de les pestanyes (la zona del mapa s'hi refereix amb aria-labelledby). */
  idPrefix: string;
  /** Quines hores es miren al radar: amb la temperatura o la pluja a 6 dies o les últimes 24 h del satèl·lit, no és el que passa ara. */
  span?: MapSpan;
}

// La segona línia (de quan és) pot ocupar dues files als mòbils de 320 px: millor que tallada.
// Miniatures fixes (sense animació): unes taques de pluja amb els colors del radar sobre el mapa fosc, i unes línies
// de vent sobre l'escala de colors del vent (utils/windField.ts).
function RadarThumb({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" className={`${className} shrink-0 rounded-lg ring-1 ring-white/10`}>
      <rect width="40" height="40" fill="#0b1220" />
      <path d="M0 29 C8 26 13 31 21 28 S34 24 40 27" stroke="rgba(148,163,184,0.35)" strokeWidth="1" fill="none" />
      <ellipse cx="14" cy="15" rx="11" ry="7" fill="#0e7490" />
      <ellipse cx="16" cy="16" rx="6.5" ry="4.2" fill="#16a34a" />
      <ellipse cx="17" cy="16.5" rx="3" ry="2" fill="#facc15" />
      <ellipse cx="18" cy="16.8" rx="1.2" ry="0.9" fill="#ef4444" />
      <ellipse cx="30" cy="30" rx="7" ry="4.5" fill="#0e7490" />
      <ellipse cx="30" cy="30.5" rx="3" ry="2" fill="#16a34a" />
    </svg>
  );
}

function WindThumb({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" className={`${className} shrink-0 rounded-lg ring-1 ring-white/10`}>
      <rect width="40" height="40" fill="#1d4fbf" />
      <path d="M0 14 C12 10 24 22 40 15 L40 40 L0 40 Z" fill="#0fb5c9" />
      <path d="M0 24 C12 20 24 31 40 25 L40 40 L0 40 Z" fill="#16b886" />
      <path d="M0 33 C12 29 24 38 40 33 L40 40 L0 40 Z" fill="#f2c12e" />
      <path d="M3 9 C12 5 22 13 37 7" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <path d="M3 19 C13 15 23 24 37 17" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <path d="M3 29 C13 25 23 34 37 27" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function RadarViewTabs({ view, onChange, panelId, idPrefix, span = 'radar' }: RadarViewTabsProps) {
  const { t } = useTranslation();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const radarSub = span === 'forecast' || span === 'rain' ? t('windTabSub', 'Previsió 6 dies')
    : span === 'history' ? t('radarTabSubHistory', 'Últimes 24 h') : t('radarTabSub', 'En directe');
  const tabs = [
    { key: 'radar' as const, label: t('btnRadar'), sub: radarSub, Thumb: RadarThumb },
    { key: 'wind' as const, label: t('btnWind'), sub: t('windTabSub', 'Previsió 6 dies'), Thumb: WindThumb }
  ];

  // Fletxes (i Inici/Fi): a l'altra pestanya, que queda triada (només n'hi ha dues).
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    if (tabs[next].key !== view) onChange(tabs[next].key);
    refs.current[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={t('radarViewsLabel', 'Tipus de mapa')} className="flex-1 sm:flex-none grid grid-cols-2 gap-2 min-w-0">
      {tabs.map(({ key, label, sub, Thumb }, i) => {
        const selected = view === key;
        const wind = key === 'wind';
        return (
          <button
            key={key}
            ref={(el) => { refs.current[i] = el; }}
            id={`${idPrefix}-${key}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => { if (!selected) onChange(key); }}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`min-w-0 sm:w-[210px] flex items-center gap-2 sm:gap-2.5 p-1.5 pr-2 sm:p-2 sm:pr-3 rounded-2xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 ${wind ? 'focus-visible:ring-emerald-400/80' : 'focus-visible:ring-cyan-400/80'} ${
              selected
                ? wind
                  ? 'bg-emerald-500/[0.16] border-emerald-400/70'
                  : 'bg-cyan-500/[0.16] border-cyan-400/70'
                : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07] hover:border-white/20'
            }`}
          >
            <Thumb />
            <span className="min-w-0">
              <span className={`block truncate text-[15px] leading-tight font-bold ${selected ? 'text-white' : 'text-slate-300'}`}>{label}</span>{' '}
              <span className={`block mt-0.5 text-[11.5px] leading-snug ${selected ? (wind ? 'text-emerald-300' : 'text-cyan-300') : 'text-slate-400'}`}>{sub}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** El nom del mapa obert, quan no hi ha pestanyes: la miniatura, «Radar» o «Vent» i de quan és. És el títol del diàleg
 *  (aria-labelledby del modal apunta a l'id). Sense vora ni fons, perquè no sembli un botó. */
export function RadarViewTitle({ view, id, projectionMinutes = 0, span = 'radar' }: { view: RadarMapView; id: string; projectionMinutes?: number; span?: MapSpan }) {
  const { t } = useTranslation();
  // RainViewer no en té, i de vegades LibreWXR només en dona 50 min.
  const radarSub = span === 'forecast' ? t('radarTitleSubForecast', 'Temperatura, previsió 6 dies')
    : span === 'rain' ? t('radarTitleSubRain', 'Pluja, previsió 6 dies')
    : span === 'history' ? t('radarTitleSubHistory', 'Satèl·lit, últimes 24 h')
    : projectionMinutes > 0
      ? t('radarTitleSubProjection', { span: projectionMinutes === 60 ? '1 h' : `${projectionMinutes} min` })
      : t('radarTabSub', 'En directe');
  const wind = view === 'wind';
  const Thumb = wind ? WindThumb : RadarThumb;
  return (
    <h3 id={id} className="min-w-0 flex items-center gap-2.5 sm:gap-3">
      <Thumb className="w-10 h-10" />
      <span className="min-w-0">
        <span className="block truncate text-[17px] leading-tight font-bold text-white">{wind ? t('btnWind') : t('btnRadar')}</span>{' '}
        <span className={`block mt-0.5 text-xs leading-snug ${wind ? 'text-emerald-300' : 'text-cyan-300'}`}>
          {wind ? t('windTabSub', 'Previsió 6 dies') : radarSub}
        </span>
      </span>
    </h3>
  );
}
