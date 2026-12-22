// src/components/radar/RadarPlaybackControls.tsx
// La barra de temps del radar: les imatges mesurades i, a partir d'«ara», la projecció (utils/radarTimeline.ts), amb la
// pluja o la neu al mig del mapa a cada hora.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import type { PlaceRain } from '../../hooks/radar/useRadarPlaceRain';
import { formatDecimal } from '../../utils/formatters';
import { placeTime } from '../../utils/placeClock';
import { snowCmFromWater } from '../../utils/precipKind';
import { RADAR_FRESH_SEC } from '../../utils/radarTimeline';
import { rainColor, type RadarPalette } from '../../utils/rainPalette';
import { localClockMinute, type ZoneCtx } from '../../utils/solar/solarTime';
import type { TimeBarLabel } from '../../utils/timeBarLabels';
import { MapTimeBar, type TimeBarColumn, type TimeBarLayout } from './MapTimeBar';

interface RadarPlaybackControlsProps {
  isPlaying: boolean;
  togglePlay: () => void;
  /** Hores de totes les imatges (segons Unix, en ordre), la que es veu i l'última mesurada: les de després són projecció. */
  frameTimes: ReadonlyArray<number>;
  frameIndex: number;
  nowIndex: number;
  onSeek: (index: number) => void;
  /** El rellotge del mòbil (segons). */
  nowSec: number;
  /** La pluja al punt de la barra (useMapPoint) a cada imatge; null, no se sap. */
  placeRain: ReadonlyArray<PlaceRain | null>;
  /** Aquest punt és el lloc consultat, o el centre d'un mapa que s'ha mogut. */
  atPlace: boolean;
  palette: RadarPalette;
  /** El fus del lloc consultat: totes les hores de la barra són les d'allà. */
  zone: ZoneCtx;
}

const DRY_COLOR = '#475569';
/** Pluja de 50 dBZ (uns 50 mm/h) o més: la columna sencera. */
const FULL_COLUMN_DBZ = 50;
/** Per sota d'això, l'app no en diu pluja (el mateix llindar que els avisos del radar). */
const DRY_MM_PER_HOUR = 0.1;

/**
 * A partir de 55 dBZ (100 mm/h) sol haver-hi calamarsa, que reflecteix molt més que la pluja: la xifra que en surt (200, 400
 * mm/h) no és real.
 */
const HAIL_DBZ = 55;

/**
 * La primera imatge de cada hora o de cada mitja hora del rellotge del lloc: n'hi ha una cada 10 min. Gairebé pertot són les
 * en punt i les mitges, però al Nepal (UTC+5:45) cauen als minuts 5, 15, 25…, i amb les en punt no hi hauria cap etiqueta.
 */
const startsEvery = (minutes: number) => (sec: number, zone: ZoneCtx) => localClockMinute(sec * 1000, zone) % minutes < 10;
const isHour = startsEvery(60);
const isHalfHour = startsEvery(30);

export function RadarPlaybackControls({
  isPlaying, togglePlay, frameTimes, frameIndex, nowIndex, onSeek, nowSec, placeRain, atPlace, palette, zone
}: RadarPlaybackControlsProps) {
  const { t, lang } = useTranslation();
  const count = frameTimes.length;
  const lastIndex = count - 1;
  const index = Math.max(0, Math.min(lastIndex, frameIndex));
  const sec = frameTimes[index];
  const measuredSec = frameTimes[nowIndex];
  // Si l'última imatge ja no és d'ara, no se'n diu «ara»: es diu quant fa.
  const fresh = measuredSec !== undefined && nowSec - measuredSec <= RADAR_FRESH_SEC;
  const hasProjection = nowIndex >= 0 && nowIndex < lastIndex;
  const projected = hasProjection && index > nowIndex;

  const minutesAgo = sec === undefined ? 0 : Math.max(0, Math.round((nowSec - sec) / 60));
  const minutesAhead = projected ? Math.round((sec - measuredSec) / 60) : 0;
  const tag = sec === undefined ? { text: '' }
    : projected ? { text: t('radarProjectionTag', { n: minutesAhead }), short: `+${minutesAhead} min`, projection: true }
      : index === nowIndex && fresh ? { text: t('now') }
        : { text: t('animFrameAge', { n: minutesAgo }) };

  const rain = placeRain[index] ?? null;
  const wet = rain !== null && rain.mmPerHour >= DRY_MM_PER_HOUR;
  const snow = wet && rain.snow;
  // Amb «≈» (i «uns» al lector de pantalla): els mm/h surten del que el radar veu a dalt, no de l'aigua que arriba a terra.
  // Contra uns 2.000 casos de pluviòmetre (desembre del 2026), la meitat es desviaven més del doble o de la meitat.
  // La neu, en cm, com a tota l'app (precipKind.ts): el radar en dona l'aigua, i 1 mm d'aigua fa uns 0,7 cm de neu.
  const perHour = !wet ? 0 : snow ? snowCmFromWater(rain.mmPerHour) : rain.mmPerHour;
  const amount = !wet || rain.dbz > HAIL_DBZ ? null
    : `${perHour >= 9.95 ? Math.round(perHour) : formatDecimal(perHour, lang)} ${snow ? 'cm/h' : 'mm/h'}`;
  const exactText = !wet ? t('timeBarDry') : snow ? '>70 cm/h' : '>100 mm/h';
  const spokenValue = amount ? t('timeBarApprox', { value: amount }) : exactText;
  const value = rain && {
    text: amount ? `≈\u00a0${amount}` : exactText,
    color: (wet && rainColor(rain.dbz, palette)) || DRY_COLOR,
    snow
  };
  const valueCaption = snow ? t(atPlace ? 'timeBarSnowHere' : 'timeBarSnowCenter') : t(atPlace ? 'timeBarHere' : 'timeBarCenter');

  const columns = useMemo<TimeBarColumn[]>(() => frameTimes.map((_, k) => {
    const r = placeRain[k];
    if (!r) return null;
    const color = r.mmPerHour >= DRY_MM_PER_HOUR ? rainColor(r.dbz, palette) : null;
    return color ? { level: Math.min(1, r.dbz / FULL_COLUMN_DBZ), color, snow: r.snow } : { level: 0.08, color: DRY_COLOR };
  }), [frameTimes, placeRain, palette]);

  const labelsFor = ({ wide, trackPx }: TimeBarLayout): TimeBarLabel[] => {
    const labels: TimeBarLabel[] = [];
    // Al mòbil les hores van dins la pista: acaba abans de la columna d'ara, perquè el cursor no la tapi.
    if (fresh) labels.push({ text: t('now').toUpperCase(), at: (wide ? nowIndex + 1 : nowIndex) / count, anchor: wide && hasProjection ? 'middle' : 'end', tone: 'now' });
    if (hasProjection) {
      const span = Math.round((frameTimes[lastIndex] - measuredSec) / 60);
      labels.push({ text: span === 60 ? '+1 h' : `+${span} min`, at: 1, anchor: 'end', tone: 'projection' });
    }
    // Primer les hores en punt i després les mitges: si no hi caben totes, es queden les primeres.
    const at = (k: number) => (k + 0.5) / count;
    const add = (k: number) => {
      // Al mòbil, la de la primera columna projectada comença a la línia d'ara: centrada, el cursor d'ara en tapava el principi.
      const nextToNow = !wide && hasProjection && k === nowIndex + 1;
      labels.push({ text: placeTime(frameTimes[k], zone), at: nextToNow ? k / count : at(k), anchor: nextToNow ? 'start' : 'middle', tone: k > nowIndex ? 'projection' : 'plain' });
    };
    frameTimes.forEach((time, k) => { if (isHour(time, zone)) add(k); });
    if (trackPx > 330) frameTimes.forEach((time, k) => { if (isHalfHour(time, zone) && !isHour(time, zone)) add(k); });
    return labels;
  };

  const time = placeTime(sec, zone);
  const sliderValue = sec === undefined ? ''
    : [
      projected ? t('radarFrameProjection', { time, n: minutesAhead })
        : index === nowIndex && fresh ? t('radarFrameNow', { time }) : t('radarFrameValue', { time, n: minutesAgo }),
      ...(value ? [t(atPlace ? 'timeBarHereValue' : 'timeBarCenterValue', { value: snow ? `${t('timeBarSnow')}, ${spokenValue}` : spokenValue })] : [])
    ].join(', ');

  return (
    <MapTimeBar
      kind="radar"
      count={count}
      index={index}
      onSeek={onSeek}
      playing={isPlaying}
      onTogglePlay={togglePlay}
      time={time}
      tag={tag}
      value={value}
      valueCaption={valueCaption}
      columns={columns}
      projectionFrom={hasProjection ? nowIndex + 1 : null}
      labelsFor={labelsFor}
      sliderLabel={t('radarTimeline')}
      sliderValue={sliderValue}
      nowIndex={nowIndex >= 0 ? nowIndex : null}
    />
  );
}
