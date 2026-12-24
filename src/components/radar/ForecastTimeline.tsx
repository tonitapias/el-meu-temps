// src/components/radar/ForecastTimeline.tsx
// La barra de previsió, la mateixa per al vent (WindTimeline), la temperatura (TemperatureTimeline) i la pluja (RainForecastTimeline): les hores del model
// d'ara fins a uns sis dies, amb els dies a la pista i, a cada hora, el valor al mig del mapa amb els colors del mapa.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import type { Language } from '../../translations';
import { forecastDayLabel } from '../../utils/forecastDayLabel';
import { getSafeLocale } from '../../utils/formatters';
import { placeTime } from '../../utils/placeClock';
import { diffDays, localDateOf, type ZoneCtx } from '../../utils/solar/solarTime';
import { labelWidth, type TimeBarLabel } from '../../utils/timeBarLabels';
import { MapTimeBar, type TimeBarColumn, type TimeBarLayout } from './MapTimeBar';

export interface ForecastBarProps {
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
  /** El punt de la barra (useMapPoint) és el lloc consultat, o el centre d'un mapa que s'ha mogut. */
  atPlace: boolean;
}

interface ForecastTimelineProps extends ForecastBarProps {
  kind: 'wind' | 'temperature' | 'rain';
  columns: ReadonlyArray<TimeBarColumn>;
  /** El valor de l'hora que es veu; null si encara no se sap. */
  value: { text: string; color: string } | null;
  sliderLabel: string;
}

/** «Dc» i «Dc 23» (l'anglès posaria el número davant) d'una data «2026-12-23». */
function weekday(date: string, lang: Language): string {
  const name = new Date(`${date}T12:00:00Z`).toLocaleDateString(getSafeLocale(lang), { weekday: 'short', timeZone: 'UTC' }).replace(/\.$/, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
const weekdayAndDay = (date: string, lang: Language) => `${weekday(date, lang)} ${Number(date.slice(8))}`;

export function ForecastTimeline({ kind, steps, index, onSeek, playing, onTogglePlay, loading, nowSec, zone, atPlace, columns, value, sliderLabel }: ForecastTimelineProps) {
  const { t, lang } = useTranslation();
  const count = steps.length;
  const i = Math.max(0, Math.min(count - 1, index));
  const sec = steps[i];

  // On comença cada dia (la barra va per passos: els dos primers dies, d'hora en hora, hi ocupen més lloc).
  const dates = useMemo(() => steps.map((step) => localDateOf(step * 1000, zone)), [steps, zone]);
  const dayStarts = useMemo(() => dates.flatMap((date, k) => (k > 0 && date !== dates[k - 1] ? [k] : [])), [dates]);
  const todayDate = localDateOf(nowSec * 1000, zone);

  const labelsFor = ({ trackPx }: TimeBarLayout): TimeBarLabel[] => [0, ...dayStarts].flatMap((from, d): TimeBarLabel[] => {
    const to = dayStarts[d] ?? count;
    const room = ((to - from) / count) * trackPx - 3;
    // El primer dia és avui, llevat que l'hora més propera a la d'ara ja sigui de l'endemà.
    const names = dates[from] === todayDate ? [t('today'), weekday(dates[from], lang)] : [weekdayAndDay(dates[from], lang), weekday(dates[from], lang)];
    const text = names.find((name) => labelWidth(name) <= room);
    return text ? [{ text, at: (from + to) / 2 / count, anchor: 'middle', tone: i >= from && i < to ? 'active' : 'plain' }] : [];
  });

  // «Demà · dc 23»: el dia de la setmana també, perquè les etiquetes de la pista en diuen així.
  const day = sec === undefined ? '' : forecastDayLabel(sec, nowSec, lang, t('today'), t('tomorrow'), zone);
  const daysAhead = sec === undefined ? 0 : diffDays(todayDate, dates[i]);
  const shortDay = sec === undefined ? '' : weekdayAndDay(dates[i], lang);
  const tag = daysAhead === 0 ? { text: day } : { text: daysAhead === 1 ? `${day} · ${shortDay}` : shortDay, short: shortDay };
  const time = placeTime(sec, zone);

  return (
    <MapTimeBar
      kind={kind}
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
      bare={kind === 'rain'}
      dayStarts={dayStarts}
      labelsFor={labelsFor}
      sliderLabel={sliderLabel}
      sliderValue={[day, time, ...(value ? [t(atPlace ? 'timeBarHereValue' : 'timeBarCenterValue', { value: value.text })] : [])].join(', ')}
      nowIndex={0}
    />
  );
}
