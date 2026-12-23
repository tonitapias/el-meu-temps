// src/components/radar/WindTimeline.tsx
// Barra de previsió del mapa de vent: d'hora en hora els dos primers dies i de tres en tres després (windTimelineSteps), amb
// el vent, les ratxes o el jet.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import { JET_LEGEND, JET_STOPS, WIND_STOPS, windRgb, type WindColorMode } from '../../utils/windField';
import { ForecastTimeline, type ForecastBarProps } from './ForecastTimeline';
import type { TimeBarColumn } from './MapTimeBar';

interface WindTimelineProps extends ForecastBarProps {
  mode: WindColorMode;
  /** El vent al punt de la barra a cada hora (km/h); null si encara no se sap. */
  placeWind: ReadonlyArray<number | null> | null;
  /** El que diu el mapa en aquest punt, a l'hora que es veu (null mentre es llegeix): passa davant de la sèrie. */
  shownWind?: number | null;
}

// Columna sencera: vent i ratxes de 80 km/h, i el màxim de la llegenda del jet.
const FULL_COLUMN_KMH = 80;
const windColor = (kmh: number, mode: WindColorMode) => `rgb(${windRgb(kmh, mode === 'jet' ? JET_STOPS : WIND_STOPS).join(', ')})`;
const windLevel = (kmh: number, mode: WindColorMode) => Math.max(0.08, Math.min(1, kmh / (mode === 'jet' ? JET_LEGEND.max : FULL_COLUMN_KMH)));

export function WindTimeline({ mode, placeWind, shownWind = null, ...bar }: WindTimelineProps) {
  const { t } = useTranslation();
  const { steps, index } = bar;
  const columns = useMemo<TimeBarColumn[]>(() => steps.map((_, k) => {
    const kmh = placeWind?.[k] ?? null;
    return kmh === null ? null : { level: windLevel(kmh, mode), color: windColor(kmh, mode) };
  }), [steps, placeWind, mode]);
  const kmh = shownWind ?? placeWind?.[index] ?? null;
  const value = kmh === null ? null : { text: `${Math.round(kmh)} km/h`, color: windColor(kmh, mode) };
  return <ForecastTimeline {...bar} kind="wind" columns={columns} value={value} sliderLabel={t('windTimeline')} />;
}
