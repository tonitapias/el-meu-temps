// src/components/radar/WindTimeline.tsx
// Barra de previsió del mapa de vent: les hores del model d'ara fins a uns sis dies, d'hora en hora els dos primers dies i
// de tres en tres després (windTimelineSteps), amb el vent, les ratxes o el jet al mig del mapa a cada hora i els colors del mapa.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import type { Language } from '../../translations';
import { forecastDayLabel } from '../../utils/forecastDayLabel';
import { getSafeLocale } from '../../utils/formatters';
import { placeTime } from '../../utils/placeClock';
import { diffDays, localDateOf, type ZoneCtx } from '../../utils/solar/solarTime';
import { JET_LEGEND, JET_STOPS, WIND_STOPS, windRgb, type WindColorMode } from '../../utils/windField';
import { labelWidth, type TimeBarLabel } from '../../utils/timeBarLabels';
import { MapTimeBar, type TimeBarColumn, type TimeBarLayout } from './MapTimeBar';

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
  /** El fus del lloc consultat: les hores i els dies de la barra són els d'allà. */
  zone: ZoneCtx;
  mode: WindColorMode;
  /** El vent al punt de la barra (useMapPoint) a cada hora (km/h); null si encara no se sap. */
  placeWind: ReadonlyArray<number | null> | null;
  /** Aquest punt és el lloc consultat, o el centre d'un mapa que s'ha mogut. */
  atPlace: boolean;
  /** El que diu el mapa en aquest punt, a l'hora que es veu (null mentre es llegeix): passa davant de la sèrie. */
  shownWind?: number | null;
}

/** «Dc» i «Dc 23» (l'anglès posaria el número davant) d'una data «2026-12-23». */
function weekday(date: string, lang: Language): string {
  const name = new Date(`${date}T12:00:00Z`).toLocaleDateString(getSafeLocale(lang), { weekday: 'short', timeZone: 'UTC' }).replace(/\.$/, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
const weekdayAndDay = (date: string, lang: Language) => `${weekday(date, lang)} ${Number(date.slice(8))}`;

// Columna sencera: vent i ratxes de 80 km/h, i el màxim de la llegenda del jet.
const FULL_COLUMN_KMH = 80;
const windColor = (kmh: number, mode: WindColorMode) => `rgb(${windRgb(kmh, mode === 'jet' ? JET_STOPS : WIND_STOPS).join(', ')})`;
const windLevel = (kmh: number, mode: WindColorMode) => Math.max(0.08, Math.min(1, kmh / (mode === 'jet' ? JET_LEGEND.max : FULL_COLUMN_KMH)));

export function WindTimeline({ steps, index, onSeek, playing, onTogglePlay, loading, nowSec, zone, mode, placeWind, atPlace, shownWind = null }: WindTimelineProps) {
  const { t, lang } = useTranslation();
  const count = steps.length;
  const i = Math.max(0, Math.min(count - 1, index));
  const sec = steps[i];

  // On comença cada dia (la barra va per passos: els dos primers dies, d'hora en hora, hi ocupen més lloc).
  const dates = useMemo(() => steps.map((step) => localDateOf(step * 1000, zone)), [steps, zone]);
  const dayStarts = useMemo(() => dates.flatMap((date, k) => (k > 0 && date !== dates[k - 1] ? [k] : [])), [dates]);

  const columns = useMemo<TimeBarColumn[]>(() => steps.map((_, k) => {
    const kmh = placeWind?.[k] ?? null;
    return kmh === null ? null : { level: windLevel(kmh, mode), color: windColor(kmh, mode) };
  }), [steps, placeWind, mode]);

  const labelsFor = ({ trackPx }: TimeBarLayout): TimeBarLabel[] => [0, ...dayStarts].flatMap((from, d): TimeBarLabel[] => {
    const to = dayStarts[d] ?? count;
    const room = ((to - from) / count) * trackPx - 3;
    const names = d === 0 ? [t('today'), weekday(dates[from], lang)] : [weekdayAndDay(dates[from], lang), weekday(dates[from], lang)];
    const text = names.find((name) => labelWidth(name) <= room);
    return text ? [{ text, at: (from + to) / 2 / count, anchor: 'middle', tone: i >= from && i < to ? 'active' : 'plain' }] : [];
  });

  // «Demà · dc 23»: el dia de la setmana també, perquè les etiquetes de la pista en diuen així.
  const day = sec === undefined ? '' : forecastDayLabel(sec, nowSec, lang, t('today'), t('tomorrow'), zone);
  const daysAhead = sec === undefined ? 0 : diffDays(localDateOf(nowSec * 1000, zone), dates[i]);
  const shortDay = sec === undefined ? '' : weekdayAndDay(dates[i], lang);
  const tag = daysAhead === 0 ? { text: day } : { text: daysAhead === 1 ? `${day} · ${shortDay}` : shortDay, short: shortDay };

  const kmh = shownWind ?? placeWind?.[i] ?? null;
  const value = kmh === null ? null : { text: `${Math.round(kmh)} km/h`, color: windColor(kmh, mode) };
  const time = placeTime(sec, zone);

  return (
    <MapTimeBar
      kind="wind"
      count={count}
      index={i}
      onSeek={onSeek}
      playing={playing}
      onTogglePlay={onTogglePlay}
      time={time}
      pending={loading}
      tag={tag}
      value={value}
      valueCaption={t(atPlace ? 'timeBarHere' : 'timeBarCenter')}
      columns={columns}
      joined
      dayStarts={dayStarts}
      labelsFor={labelsFor}
      sliderLabel={t('windTimeline')}
      sliderValue={[day, time, ...(value ? [t(atPlace ? 'timeBarHereValue' : 'timeBarCenterValue', { value: value.text })] : [])].join(', ')}
      nowIndex={0}
    />
  );
}
