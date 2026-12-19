// src/components/radar/WindTimeline.tsx
// Barra de previsió del mapa de vent: les hores del model d'ara fins a uns sis dies, d'hora en hora els dos primers
// dies i de tres en tres després (windTimelineSteps). La mateixa forma que els controls del radar
// (RadarPlaybackControls): reproduir a l'esquerra, la targeta de l'hora al mig (s'hi arrossega el dit) i, a la
// dreta, tornar a ara. Sense desenfocament de fons: les partícules es mouen per sota, i el navegador l'hauria de
// tornar a calcular a cada fotograma.
import { History, Pause, Play } from 'lucide-react';
import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from '../../i18n';
import { getSafeLocale } from '../../utils/formatters';

interface WindTimelineProps {
  /** Hores de la barra (segons Unix, en ordre). */
  steps: ReadonlyArray<number>;
  index: number;
  onSeek: (index: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  /** L'hora triada encara es llegeix. */
  loading: boolean;
  /** Ara (segons): per dir «avui» i «demà». */
  nowSec: number;
  formatTime: (ts?: number | null) => string;
}

const dayStart = (sec: number) => {
  const d = new Date(sec * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

export function WindTimeline({ steps, index, onSeek, playing, onTogglePlay, loading, nowSec, formatTime }: WindTimelineProps) {
  const { t, lang } = useTranslation();
  const lastIndex = steps.length - 1;
  const i = Math.max(0, Math.min(lastIndex, index));
  const sec = steps[i];
  const canSeek = lastIndex > 0;
  const progress = lastIndex > 0 ? (i / lastIndex) * 100 : 0;

  // Avui, demà o el dia de la setmana («dl. 22»), en l'idioma de l'app i a l'hora del mòbil (com l'hora del radar).
  const dayLabel = (s: number) => {
    const days = Math.round((dayStart(s) - dayStart(nowSec)) / 86_400_000);
    if (days === 0) return t('today');
    if (days === 1) return t('tomorrow');
    return new Date(s * 1000).toLocaleDateString(getSafeLocale(lang), { weekday: 'short', day: 'numeric' });
  };

  // On comença cada dia, a la línia de baix (la barra va per passos, no per hores: els dos primers dies, d'hora en
  // hora, hi ocupen més lloc que els de 3 en 3 h).
  const dayTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let k = 1; k < steps.length; k++) {
      if (dayStart(steps[k]) !== dayStart(steps[k - 1])) ticks.push((k / (steps.length - 1)) * 100);
    }
    return ticks;
  }, [steps]);

  // Arrossegar sobre la targeta, com a la del radar: amb esdeveniments de punter (a l'iPhone un input range només es
  // mou pel polze). Per al teclat i el lector de pantalla, un input range natiu invisible.
  const dragging = useRef(false);
  const lastRequested = useRef<number | null>(null);
  const seekAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const target = Math.round(ratio * lastIndex);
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

  const day = sec === undefined ? '' : dayLabel(sec);
  const time = sec === undefined ? '--:--' : formatTime(sec);

  return (
    <div data-testid="wind-timeline" className="absolute bottom-[max(env(safe-area-inset-bottom,24px),24px)] left-1/2 -translate-x-1/2 z-[1000] w-[94%] sm:w-[450px] flex items-center justify-between gap-3 pointer-events-none">
      <button
        type="button"
        onClick={onTogglePlay}
        disabled={!canSeek}
        className={`pointer-events-auto flex items-center justify-center w-16 h-16 rounded-2xl transition-colors duration-300 shrink-0 active:scale-95 border shadow-[0_8px_32px_rgba(0,0,0,0.6)] ${playing ? 'bg-[#050810]/90 border-white/20 text-emerald-300 shadow-[inset_0_0_15px_rgba(16,185,129,0.15)]' : 'bg-emerald-500 border-emerald-400/50 text-black shadow-[0_0_20px_rgba(16,185,129,0.35)]'} disabled:opacity-30 disabled:cursor-not-allowed`}
        aria-label={playing ? t('btnPause') : t('btnPlay')}
      >
        {playing ? <Pause className="w-7 h-7 fill-current" /> : <Play className="w-7 h-7 fill-current ml-1.5" />}
      </button>

      <div
        data-testid="wind-scrubber"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`pointer-events-auto relative flex flex-col flex-1 min-w-0 items-center justify-center h-16 bg-[#050810]/85 border border-white/15 rounded-2xl shadow-[0_8px_32px_rgba(0,0,0,0.6)] px-4 ring-1 ring-white/5 select-none overflow-hidden ${canSeek ? 'cursor-ew-resize touch-none pb-3' : ''}`}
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
              aria-label={t('windTimeline')}
              aria-valuetext={`${day}, ${time}`}
              data-testid="wind-timeline-input"
              className="peer sr-only"
            />
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-2xl peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-emerald-400/80" />
          </>
        )}
        <span className="block max-w-full truncate whitespace-nowrap leading-none text-[10px] text-emerald-300 font-mono font-black uppercase tracking-[0.12em] mb-1">
          {day}
        </span>
        <div className="flex items-center gap-3 max-w-full leading-none">
          {/* Ple, l'hora ja es veu; buit, encara es llegeix. */}
          <span aria-hidden="true" className={`shrink-0 h-2.5 w-2.5 rounded-full border-2 transition-colors ${loading ? 'border-emerald-400/70 bg-transparent' : 'border-emerald-400 bg-emerald-400'}`} />
          <span className={`whitespace-nowrap leading-none font-mono font-black text-2xl tracking-tighter tabular-nums transition-opacity ${loading ? 'text-white/60' : 'text-white'}`}>
            {time}
          </span>
        </div>
        {canSeek && (
          <span aria-hidden="true" data-testid="wind-progress" className="pointer-events-none absolute left-4 right-4 bottom-1.5 h-1 rounded-full bg-white/15">
            {dayTicks.map((left) => (
              <span key={left} className="absolute -top-1 h-3 w-px bg-white/35" style={{ left: `${left}%` }} />
            ))}
            <span className="absolute inset-y-0 left-0 rounded-full bg-emerald-400/80" style={{ width: `${progress}%` }} />
            <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.8)]" style={{ left: `${progress}%` }} />
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => onSeek(0)}
        disabled={i === 0}
        className="pointer-events-auto flex items-center justify-center w-16 h-16 rounded-2xl bg-[#050810]/80 hover:bg-[#050810]/95 border border-white/15 text-slate-200 hover:text-emerald-300 transition-colors duration-300 active:scale-95 shrink-0 shadow-[0_8px_32px_rgba(0,0,0,0.6)] disabled:opacity-30 disabled:cursor-not-allowed"
        title={t('windNow')}
        aria-label={t('windNow')}
      >
        <History className="w-6 h-6" />
      </button>
    </div>
  );
}
