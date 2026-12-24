// src/components/radar/RainForecastTimeline.tsx
// Barra de la pluja prevista («Radar · 6 dies» amb la Pluja encesa): els mm/h del model al punt que llegeix la barra, amb els
// colors del mapa, que no són els del radar. Les hores seques són una ratlla grisa, com a la barra del radar.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import { rainText } from '../../utils/mapProbe';
import { rainColumnLevel, rainForecastColor, type RainForecastTheme } from '../../utils/rainForecast';
import { ForecastTimeline, type ForecastBarProps } from './ForecastTimeline';
import type { TimeBarColumn } from './MapTimeBar';

interface RainForecastTimelineProps extends ForecastBarProps {
  theme: RainForecastTheme;
  /** Els mm/h al punt de la barra a cada hora; null si encara no se saben. */
  placeRain: ReadonlyArray<number | null> | null;
  /** El que diu el mapa en aquest punt, a l'hora que es veu (null mentre es llegeix): passa davant de la sèrie. */
  shownRain?: number | null;
}

const DRY_COLOR = '#475569';

export function RainForecastTimeline({ theme, placeRain, shownRain = null, ...bar }: RainForecastTimelineProps) {
  const { t, lang } = useTranslation();
  const { steps, index } = bar;
  const columns = useMemo<TimeBarColumn[]>(() => steps.map((_, k) => {
    const mm = placeRain?.[k] ?? null;
    return mm === null ? null : { level: rainColumnLevel(mm), color: rainForecastColor(mm, theme) ?? DRY_COLOR };
  }), [steps, placeRain, theme]);
  const mm = shownRain ?? placeRain?.[index] ?? null;
  const value = mm === null ? null : { text: rainText(mm, lang, t('timeBarDry', 'Sec')), color: rainForecastColor(mm, theme) ?? DRY_COLOR };
  return <ForecastTimeline {...bar} kind="rain" columns={columns} value={value} sliderLabel={t('rainForecastTimeline', 'Hora de la pluja prevista')} />;
}
