// src/components/radar/TemperatureTimeline.tsx
// Barra de previsió de la temperatura («Radar · 6 dies»): la de 2 m, la de 850 hPa o la de 500 hPa al punt que llegeix la
// barra, amb els colors del mapa. A cada hora, columnes més altes com més càlid és respecte dels altres dies.
import { useMemo } from 'react';
import { useTranslation } from '../../i18n';
import { formatTemp, type WeatherUnit } from '../../utils/formatters';
import { surfaceTempRgb, type TempLevel } from '../../utils/surfaceTemperature';
import { temperatureColumnLevels } from '../../utils/temperatureForecast';
import { ForecastTimeline, type ForecastBarProps } from './ForecastTimeline';
import type { TimeBarColumn } from './MapTimeBar';

interface TemperatureTimelineProps extends ForecastBarProps {
  level: TempLevel;
  /** La unitat de l'app, com el valor d'un punt del mapa. */
  unit: WeatherUnit;
  /** La temperatura al punt de la barra a cada hora (°C); null si encara no se sap. */
  placeTemps: ReadonlyArray<number | null> | null;
  /** El que diu el mapa en aquest punt, a l'hora que es veu (null mentre es llegeix): passa davant de la sèrie. */
  shownTemp?: number | null;
}

const tempColor = (celsius: number, level: TempLevel) => `rgb(${surfaceTempRgb(celsius, level).join(', ')})`;

export function TemperatureTimeline({ level, unit, placeTemps, shownTemp = null, ...bar }: TemperatureTimelineProps) {
  const { t } = useTranslation();
  const { steps, index } = bar;
  const columns = useMemo<TimeBarColumn[]>(() => {
    const temps = steps.map((_, k) => placeTemps?.[k] ?? null);
    const heights = temperatureColumnLevels(temps);
    return temps.map((c, k) => (c === null ? null : { level: heights[k] ?? 0, color: tempColor(c, level) }));
  }, [steps, placeTemps, level]);
  const celsius = shownTemp ?? placeTemps?.[index] ?? null;
  const value = celsius === null ? null : { text: `${formatTemp(celsius, unit)}°`, color: tempColor(celsius, level) };
  return <ForecastTimeline {...bar} kind="temperature" columns={columns} value={value} sliderLabel={t('temperatureTimeline', 'Hora de la previsió de temperatura')} />;
}
