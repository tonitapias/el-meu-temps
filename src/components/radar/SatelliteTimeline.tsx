// src/components/radar/SatelliteTimeline.tsx
// La barra de les últimes 24 hores del satèl·lit («2 h · 24 h»): una imatge per hora fins a l'última publicada. Les columnes diuen
// on era el sol al mig del mapa: de nit, un fil blau; de dia, més altes com més amunt.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import { pastDayLabel } from '../../utils/forecastDayLabel';
import { placeTime } from '../../utils/placeClock';
import { getSunAltAz } from '../../utils/radarPhysics';
import { daylightColumn } from '../../utils/satelliteHistory';
import { localClockMinute, localDateOf, type ZoneCtx } from '../../utils/solar/solarTime';
import type { TimeBarLabel } from '../../utils/timeBarLabels';
import { MapTimeBar, type TimeBarColumn, type TimeBarLayout } from './MapTimeBar';

interface SatelliteTimelineProps {
  /** Hores de les imatges (segons Unix, en ordre); buit mentre no se sap quina és l'última. */
  steps: ReadonlyArray<number>;
  index: number;
  onSeek: (index: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  /** La imatge triada encara es carrega. */
  loading: boolean;
  /** El rellotge del mòbil (segons): per dir quant fa. */
  nowSec: number;
  /** El fus del lloc consultat: les hores i els dies de la barra són els d'allà. */
  zone: ZoneCtx;
  /** El mig del mapa, per a l'alçada del sol. */
  lat: number;
  lon: number;
}

/** Pista a partir de la qual hi caben les hores de tres en tres; més estreta, de sis en sis. */
const WIDE_TRACK_PX = 420;

export function SatelliteTimeline({ steps, index, onSeek, playing, onTogglePlay, loading, nowSec, zone, lat, lon }: SatelliteTimelineProps) {
  const { t, lang } = useTranslation();
  const count = steps.length;
  const lastIndex = count - 1;
  const i = Math.max(0, Math.min(lastIndex, index));
  const sec = steps[i];

  const columns = useMemo<TimeBarColumn[]>(
    () => steps.map((step) => daylightColumn(getSunAltAz(step * 1000, lat, lon).altitude)), [steps, lat, lon]);
  const dayStarts = useMemo(() => {
    const dates = steps.map((step) => localDateOf(step * 1000, zone));
    return dates.flatMap((date, k) => (k > 0 && date !== dates[k - 1] ? [k] : []));
  }, [steps, zone]);

  const dayOf = (at: number) => pastDayLabel(at, nowSec, lang, t('today'), t('yesterday'), zone);
  const labelsFor = ({ wide, trackPx }: TimeBarLayout): TimeBarLabel[] => {
    // La primera imatge de cada tram de 6 hores (o de 3) del rellotge del lloc: el mosaic en té una cada 3 h, i no en punt.
    const every = trackPx >= WIDE_TRACK_PX ? 180 : 360;
    const blockOf = (k: number) => Math.floor(localClockMinute(steps[k] * 1000, zone) / every);
    const hours = steps.flatMap((step, k): TimeBarLabel[] =>
      (k > 0 && !dayStarts.includes(k) && blockOf(k) !== blockOf(k - 1) ? [{ text: placeTime(step, zone), at: (k + 0.5) / count, anchor: 'middle', tone: 'plain' }] : []));
    return [
      // Al mòbil les hores van dins la pista: acaba abans de l'última columna, perquè el cursor no la tapi.
      { text: t('timeBarLast'), at: wide ? 1 : lastIndex / count, anchor: 'end', tone: 'now' },
      ...dayStarts.map((k): TimeBarLabel => ({ text: dayOf(steps[k]), at: k / count, anchor: 'start', tone: 'now' })),
      ...hours
    ];
  };

  const minutesAgo = sec === undefined ? 0 : Math.max(0, Math.round((nowSec - sec) / 60));
  const age = minutesAgo < 60 ? t('animFrameAge', { n: minutesAgo }) : t('animFrameAgeHours', { n: Math.round(minutesAgo / 60) });
  const day = sec === undefined ? '' : dayOf(sec);
  const isToday = sec !== undefined && localDateOf(sec * 1000, zone) === localDateOf(nowSec * 1000, zone);
  const time = placeTime(sec, zone);

  return (
    <MapTimeBar
      kind="satellite"
      count={count}
      index={i}
      onSeek={onSeek}
      playing={playing}
      onTogglePlay={onTogglePlay}
      time={time}
      pending={loading}
      tag={sec === undefined ? { text: '' } : { text: isToday ? age : `${day} · ${age}`, short: age }}
      value={null}
      columns={columns}
      joined
      dayStarts={dayStarts}
      labelsFor={labelsFor}
      sliderLabel={t('satelliteTimeline')}
      sliderValue={sec === undefined ? '' : `${day}, ${i === lastIndex ? t('radarFrameNow', { time }) : `${time}, ${age.toLowerCase()}`}`}
      nowIndex={count > 0 ? lastIndex : null}
    />
  );
}
