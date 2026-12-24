// src/components/radar/MapTimeBar.tsx
// La barra de temps del radar (RadarPlaybackControls), del mapa de vent (WindTimeline) i de la temperatura a 6 dies
// (TemperatureTimeline) o la pluja prevista (RainForecastTimeline), i la del satèl·lit de les últimes 24 h (SatelliteTimeline): la mateixa forma per a totes.
// Al mòbil fa 64 px d'alt, com la d'abans: reproduir, l'hora amb la seva etiqueta i el valor, i a sota la pista
// amb una columna per hora (la pluja o el vent al mig del mapa, amb els colors del mapa). A partir de 640 px, tot en una fila de
// 76 px (64 amb un mòbil apaïsat), amb les hores a sota de la pista.
//
// S'arrossega sobre tota la zona de la dreta, no només sobre la pista. Amb els esdeveniments de punter i no amb un input: a
// l'iPhone, un input range només es mou agafant-ne el polze. Per al teclat i el lector de pantalla n'hi ha un d'invisible
// (fletxes, Inici i Fi). Sense desenfocament de fons ni animacions: les partícules del vent es mouen per sota.
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { History, Pause, Play, Snowflake } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { useMinWidth } from '../solar/useMinWidth';
import { placeLabels, type TimeBarLabel, type TimeBarTone } from '../../utils/timeBarLabels';

export const TIME_BAR_WIDE_QUERY = '(min-width: 640px)';

/** Una hora de la pista: alçada (0–1), color i si és neu (la columna, nevada al capdamunt). null: no se sap. */
export type TimeBarColumn = { level: number; color: string; snow?: boolean } | null;

export interface TimeBarLayout { wide: boolean; trackPx: number }

interface MapTimeBarProps {
  kind: 'radar' | 'wind' | 'temperature' | 'rain' | 'satellite';
  /** Hores de la barra, i quina es veu. */
  count: number;
  index: number;
  onSeek: (index: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  time: string;
  /** L'hora triada encara es llegeix. */
  pending?: boolean;
  /** Què és aquesta hora («Fa 20 min», «Demà · dc 23»); `short`, per a les pistes estretes. */
  tag: { text: string; short?: string; projection?: boolean };
  /** El valor al lloc a l'hora que es veu; null si no se sap. */
  value: { text: string; color: string; snow?: boolean } | null;
  /** On és aquest valor («Al lloc», «Al centre»): a partir de 640 px. Sense, la barra no en porta cap (el satèl·lit). */
  valueCaption?: string;
  columns: ReadonlyArray<TimeBarColumn>;
  /** Columnes separades (radar), o juntes sobre una franja de color (vent i temperatura). */
  joined?: boolean;
  /** Amb les columnes juntes, sense la franja de color del darrere: amb la pluja, les hores seques són buides. */
  bare?: boolean;
  /** Primera hora projectada: una línia blanca i, a partir d'aquí, la trama de projecció. */
  projectionFrom?: number | null;
  /** Hores on comença un dia. */
  dayStarts?: ReadonlyArray<number>;
  /** Etiquetes de la pista, per ordre de preferència (placeLabels). */
  labelsFor: (layout: TimeBarLayout) => TimeBarLabel[];
  sliderLabel: string;
  sliderValue: string;
  /** L'hora d'ara a la barra. El botó per tornar-hi va dins la barra a partir de 640 px; al mòbil, BackToNowButton. */
  nowIndex: number | null;
}

// Cian, el color del mapa del radar (que és on hi ha la temperatura i el satèl·lit), i verd, el del vent.
const CYAN = { solid: 'bg-cyan-400', play: 'bg-cyan-400 border-cyan-300/60 text-[#03110f]', playing: 'text-cyan-300', tag: 'text-cyan-300', active: 'text-cyan-300', ring: 'peer-focus-visible:ring-cyan-400/80', focus: 'focus-visible:ring-cyan-400/80' } as const;
const ACCENT = {
  radar: CYAN,
  temperature: CYAN,
  rain: CYAN,
  satellite: CYAN,
  wind: { solid: 'bg-emerald-400', play: 'bg-emerald-400 border-emerald-300/60 text-[#03110f]', playing: 'text-emerald-300', tag: 'text-emerald-300', active: 'text-emerald-300', ring: 'peer-focus-visible:ring-emerald-400/80', focus: 'focus-visible:ring-emerald-400/80' }
} as const;

const TONE: Record<Exclude<TimeBarTone, 'active'>, { inside: string; below: string }> = {
  plain: { inside: 'text-white', below: 'text-slate-400' },
  now: { inside: 'text-white', below: 'text-white' },
  projection: { inside: 'text-amber-200', below: 'text-amber-200' }
};

const HATCH = 'repeating-linear-gradient(135deg, rgba(253,230,138,0.20) 0 3px, rgba(253,230,138,0.05) 3px 8px)';
/** El capdamunt nevat: per sobre de la columna, que conserva sencer el color del mapa. */
const SNOW_CAP = '0 -3px 0 #ffffff';
const LABEL_SHADOW = '0 0 3px #050810, 0 0 3px #050810';
/** Pista per sota de la qual l'etiqueta de l'hora va en curt. */
const NARROW_TRACK_PX = 260;
// Abans de poder mesurar-la: la d'un mòbil de 390 px.
const DEFAULT_TRACK_PX = 292;

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

const Columns = memo(function Columns({ columns, joined, bare, projectionFrom }: { columns: ReadonlyArray<TimeBarColumn>; joined: boolean; bare: boolean; projectionFrom: number | null }) {
  const n = columns.length;
  const strip = useMemo(() => {
    if (!joined || bare || n < 2) return null;
    const stops = columns.flatMap((c, k) => (c ? [`${c.color} ${pct((k + 0.5) / n)}`] : []));
    return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(', ')})` : null;
  }, [columns, joined, bare, n]);
  return (
    <>
      {strip && <span className="absolute inset-0 opacity-50" style={{ background: strip }} />}
      <span className="absolute inset-x-0 bottom-0 h-[60%]">
        {columns.map((c, k) => c && (
          <span
            key={k}
            data-column={k}
            data-snow={c.snow || undefined}
            className={`absolute bottom-0 ${joined ? '' : 'rounded-t-[3px]'}`}
            style={{
              left: joined ? pct(k / n) : `calc(${pct(k / n)} + 1px)`,
              width: joined ? pct(1.06 / n) : `calc(${pct(1 / n)} - 2px)`,
              height: pct(c.level),
              background: c.color,
              boxShadow: c.snow ? SNOW_CAP : undefined,
              opacity: projectionFrom !== null && k >= projectionFrom ? 0.72 : 1
            }}
          />
        ))}
      </span>
    </>
  );
});

export function MapTimeBar({
  kind, count, index, onSeek, playing, onTogglePlay, time, pending = false, tag, value, valueCaption, columns, joined = false, bare = false,
  projectionFrom = null, dayStarts, labelsFor, sliderLabel, sliderValue, nowIndex
}: MapTimeBarProps) {
  const { t } = useTranslation();
  const wide = useMinWidth(TIME_BAR_WIDE_QUERY);
  const accent = ACCENT[kind];
  const lastIndex = count - 1;
  const canSeek = lastIndex > 0;
  const i = Math.max(0, Math.min(lastIndex, index));
  const cursor = count > 0 ? pct((i + 0.5) / count) : '0%';

  const trackRef = useRef<HTMLDivElement>(null);
  const [trackPx, setTrackPx] = useState(DEFAULT_TRACK_PX);
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const width = track.clientWidth;
      if (width > 0) setTrackPx(width);
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, []);
  const labels = canSeek ? placeLabels(labelsFor({ wide, trackPx }), trackPx) : [];

  const dragging = useRef(false);
  const lastRequested = useRef<number | null>(null);
  const seekAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const target = Math.max(0, Math.min(lastIndex, Math.floor(((e.clientX - box.left) / box.width) * count)));
    if (target === lastRequested.current) return;
    lastRequested.current = target;
    onSeek(target);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canSeek || (e.pointerType === 'mouse' && e.button !== 0)) return;
    dragging.current = true;
    lastRequested.current = null;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    seekAt(e);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => { if (dragging.current) seekAt(e); };
  const endDrag = () => { dragging.current = false; };

  const timeText = (
    <span className={`shrink-0 font-mono font-black tabular-nums tracking-tighter leading-none ${wide ? 'text-2xl' : 'text-lg'} ${pending ? 'text-white/60' : 'text-white'}`}>{time}</span>
  );
  // Una sola línia, sempre: si no hi cap, es retalla.
  const tagText = (
    <span className={`min-w-0 flex-1 truncate whitespace-nowrap font-mono font-extrabold uppercase text-[10px] leading-3 tracking-[0.04em] ${tag.projection ? 'text-amber-200' : accent.tag}`}>
      {!wide && trackPx < NARROW_TRACK_PX && tag.short ? tag.short : tag.text}
    </span>
  );
  const valueText = value && (
    <span className={`shrink-0 flex items-center gap-[5px] whitespace-nowrap font-bold text-white ${wide ? 'text-[15px] leading-5' : 'text-[13px] leading-4'}`}>
      <span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px] border border-white/35" style={{ background: value.color }} />
      {value.snow && <Snowflake aria-hidden="true" data-testid="time-bar-snow" className={wide ? 'w-3.5 h-3.5' : 'w-3 h-3'} strokeWidth={2.5} />}
      {value.text}
    </span>
  );

  return (
    <div
      data-testid={`${kind}-timeline`}
      className="absolute inset-x-0 bottom-[max(env(safe-area-inset-bottom,24px),24px)] z-[1000] flex justify-center pl-[max(env(safe-area-inset-left,0px),2.6%)] pr-[max(env(safe-area-inset-right,0px),2.6%)] pointer-events-none"
    >
      <div className="pointer-events-auto w-full sm:max-w-[860px] h-16 [@media(min-width:640px)_and_(min-height:500px)]:h-[76px] flex items-center gap-2.5 sm:gap-3.5 pl-[7px] pr-2.5 sm:px-3 rounded-[18px] bg-[#050810]/[0.93] border border-white/[0.16] shadow-[0_8px_32px_rgba(0,0,0,0.6)] select-none">
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={!canSeek}
          aria-label={playing ? t('btnPause') : t('btnPlay')}
          className={`shrink-0 w-12 h-12 rounded-[14px] border flex items-center justify-center active:scale-95 focus-visible:outline-none focus-visible:ring-2 ${accent.focus} ${playing ? `bg-white/[0.08] border-white/25 ${accent.playing}` : accent.play} disabled:opacity-30 disabled:cursor-not-allowed`}
        >
          {playing ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
        </button>

        {wide && (
          <span className="w-[126px] shrink-0 flex flex-col gap-1.5">
            {timeText}
            <span className="flex">{tagText}</span>
          </span>
        )}

        <div
          data-testid={`${kind}-scrubber`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className={`relative flex-1 min-w-0 h-full flex flex-col justify-center gap-1 ${canSeek ? 'cursor-ew-resize touch-none' : ''}`}
        >
          {canSeek && (
            <>
              <input
                type="range"
                min={0}
                max={lastIndex}
                step={1}
                value={i}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label={sliderLabel}
                aria-valuetext={sliderValue}
                className="peer sr-only"
              />
              {/* El focus del teclat, a tota la zona (l'input és invisible). */}
              <span aria-hidden="true" className={`pointer-events-none absolute -inset-x-1 inset-y-1 rounded-xl peer-focus-visible:ring-2 ${accent.ring}`} />
            </>
          )}
          {!wide && <span className="flex items-center gap-2 h-4">{timeText}{tagText}{valueText}</span>}

          <div ref={trackRef} aria-hidden="true" data-testid={`${kind}-track`} className={`relative ${wide ? 'h-[52px]' : 'h-[30px]'}`}>
            <span className={`absolute inset-x-0 top-0 ${wide ? 'h-9' : 'h-[30px]'} rounded-[7px] overflow-hidden bg-white/[0.06]`}>
              {projectionFrom !== null && <span className="absolute inset-y-0 right-0" style={{ left: pct(projectionFrom / count), background: HATCH }} />}
              <Columns columns={columns} joined={joined} bare={bare} projectionFrom={projectionFrom} />
              {dayStarts?.map((k) => <span key={k} data-day-start={k} className="absolute inset-y-0 w-px bg-white/45" style={{ left: pct(k / count) }} />)}
              {projectionFrom !== null && <span className="absolute inset-y-0 w-0.5 -ml-px bg-white" style={{ left: pct(projectionFrom / count) }} />}
            </span>
            {labels.map((l) => (
              <span
                key={`${l.text}-${l.at}`}
                className={`absolute ${wide ? 'bottom-0' : 'top-px'} whitespace-nowrap font-mono font-bold text-[10px] leading-[11px] ${l.tone === 'active' ? accent.active : TONE[l.tone][wide ? 'below' : 'inside']}`}
                style={{ left: `${l.left.toFixed(1)}px`, textShadow: wide ? undefined : LABEL_SHADOW }}
              >
                {l.text}
              </span>
            ))}
            {canSeek && (
              <>
                <span data-testid={`${kind}-cursor`} className={`absolute -top-0.5 ${wide ? 'h-10' : 'h-[34px]'} w-[3px] -ml-[1.5px] rounded-sm ${accent.solid} shadow-[0_0_0_2px_rgba(5,8,16,0.85)]`} style={{ left: cursor }} />
                <span className={`absolute ${wide ? 'top-[26px]' : 'top-5'} w-3.5 h-3.5 -ml-[7px] rounded-full ${accent.solid} border-[3px] border-[#050810]`} style={{ left: cursor }} />
              </>
            )}
          </div>
        </div>

        {wide && valueCaption && (
          <span className="w-[98px] shrink-0 flex flex-col items-start gap-0.5">
            {valueText && <span className="text-[11px] leading-[14px] text-slate-400">{valueCaption}</span>}
            {valueText}
          </span>
        )}
        {wide && canSeek && nowIndex !== null && (
          <button
            type="button"
            onClick={() => onSeek(nowIndex)}
            disabled={i === nowIndex && !playing}
            title={t('timeBarBackToNow')}
            aria-label={t('timeBarBackToNow')}
            className={`shrink-0 w-11 h-11 rounded-[13px] border border-white/[0.18] flex items-center justify-center text-white hover:bg-white/[0.08] active:scale-95 focus-visible:outline-none focus-visible:ring-2 ${accent.focus} disabled:opacity-30 disabled:cursor-not-allowed`}
          >
            <History className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Tornar a l'hora d'ara, al mòbil: sura a sobre de la barra i només surt quan se'n mira una altra. A partir de 640 px va
 * dins la barra.
 */
export function BackToNowButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('timeBarBackToNow')}
      aria-label={t('timeBarBackToNow')}
      className="sm:hidden pointer-events-auto h-11 px-3 rounded-[13px] border border-white/[0.18] bg-[#050810]/90 shadow-[0_8px_32px_rgba(0,0,0,0.6)] flex items-center gap-1.5 text-white font-mono font-extrabold uppercase text-[11px] tracking-[0.08em] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
    >
      <History aria-hidden="true" className="w-[18px] h-[18px]" />
      {t('now')}
    </button>
  );
}
