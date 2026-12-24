// src/utils/detailReadings.ts
// Els valors d'ara de la pestanya Detall, calculats en un sol lloc: els llegeixen les targetes (DetailWidgetsGrid), la
// llista compacta (DetailReadingsList) i la regla que decideix què destaca (utils/detailHighlights.ts). Així una targeta,
// la seva fila i el motiu pel qual puja a dalt no es poden contradir mai.
// DOCTRINA RISC ZERO: el que falta és undefined o null, mai un 0 inventat.
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import { getCurrentDewPoint } from './weatherMath';
import { getCurrentUV } from './uvIndexUtils';
import { pressureDelta3h } from './pressureTrend';
import { resolveCurrentDisplayVisibility, type DisplayVisibility } from './visibilityDisplay';

export interface DetailReadingsInput {
  weatherData: ExtendedWeatherData;
  aqiData: Record<string, unknown> | null;
  /** Codi de temps de la capçalera (ja passat per la política de boira). */
  effectiveCode: number | null;
  freezingLevel: number | null;
  snowInversion: boolean;
}

export interface DetailReadings {
  windKmh: number | undefined;
  windDegrees: number | undefined;
  gustKmh: number | undefined;
  uvIndex: number | undefined;
  visibility: DisplayVisibility;
  /** Boira confirmada per la política de boira (la mateixa que la icona i la IA). */
  fog: boolean;
  cloudLow: number | undefined;
  cloudMid: number | undefined;
  cloudHigh: number | undefined;
  pressureHpa: number | undefined;
  /** Variació de les últimes 3 h (hPa); null si falta alguna de les dues hores. */
  pressureDelta: number | null;
  humidity: number | undefined;
  dewPoint: number | undefined;
  /** L'hora d'ara a hourly.time; −1 si no hi és. */
  hourIndex: number;
  capeSeries: Array<number | null>;
  cape: number | null;
  /** aqiData.current, tal com el llegeix AqiWidget. */
  aqiCurrent: Record<string, unknown> | undefined;
  freezingLevel: number | null;
  snowInversion: boolean;
  /** Precipita ara (més que un rastre). */
  precipitating: boolean;
  /** La cota de neu només surt si la isoterma és prou baixa. */
  showSnowLevel: boolean;
  /** Altitud del lloc (m); null si no se sap. */
  elevation: number | null;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export const buildDetailReadings = ({ weatherData, aqiData, effectiveCode, freezingLevel, snowInversion }: DetailReadingsInput): DetailReadings => {
  const { current, hourly } = weatherData;

  const hourPrefix = typeof current?.time === 'string' ? current.time.substring(0, 13) : null;
  const hourIndex = hourPrefix && Array.isArray(hourly?.time)
    ? hourly.time.findIndex(t => typeof t === 'string' && t.startsWith(hourPrefix))
    : -1;

  const humidity = num(current?.relative_humidity_2m);
  const capeSeries = Array.isArray(hourly?.cape) ? hourly.cape.map(c => (typeof c === 'number' ? c : null)) : [];

  return {
    windKmh: num(current?.wind_speed_10m),
    windDegrees: num(current?.wind_direction_10m),
    gustKmh: num(current?.wind_gusts_10m),
    uvIndex: getCurrentUV(weatherData),
    visibility: resolveCurrentDisplayVisibility(current, effectiveCode),
    fog: effectiveCode === 45 || effectiveCode === 48,
    cloudLow: num(current?.cloud_cover_low),
    cloudMid: num(current?.cloud_cover_mid),
    cloudHigh: num(current?.cloud_cover_high),
    pressureHpa: num(current?.pressure_msl),
    pressureDelta: pressureDelta3h(hourly?.pressure_msl, hourIndex),
    humidity,
    dewPoint: getCurrentDewPoint(num(current?.temperature_2m), humidity),
    hourIndex,
    capeSeries,
    cape: capeSeries[hourIndex] ?? null,
    aqiCurrent: aqiData?.current as Record<string, unknown> | undefined,
    freezingLevel,
    snowInversion,
    precipitating: (num(current?.precipitation) ?? 0) >= WEATHER_THRESHOLDS.PRECIPITATION.TRACE,
    showSnowLevel: typeof freezingLevel === 'number' && freezingLevel < WEATHER_THRESHOLDS.DEFAULTS.MAX_DISPLAY_SNOW_LEVEL,
    elevation: typeof weatherData.elevation === 'number' && Number.isFinite(weatherData.elevation) ? weatherData.elevation : null,
  };
};
