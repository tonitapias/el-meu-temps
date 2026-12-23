// src/utils/temperatureForecast.ts
// La temperatura del radar a 6 dies vista: què es dibuixa al mapa, quines hores té la barra i la sèrie del punt que llegeix.
import type { Overlays, OverlayToggleKey } from './radarPhysics';
import { loadPlaceSeries, type PlaceSeries } from './placeSeries';
import { TEMP_LEVEL_VARIABLE, type TempLevel } from './surfaceTemperature';
import { windTimelineSteps } from './windField';

/**
 * Les capes que amb la previsió no es veuen: les que són d'ara mateix o d'ahir (la pluja del radar, els llamps, l'ombra de
 * la nit i els focs). A sobre de la temperatura de demà passat, enganyarien.
 */
export const FORECAST_HIDDEN_LAYERS: readonly OverlayToggleKey[] = ['precip', 'lightning', 'night', 'nasaFires'];

/** El que es dibuixa amb la previsió: tot el que té encès l'usuari, llevat d'aquestes. */
export const temperatureForecastOverlays = (o: Overlays): Overlays =>
  ({ ...o, ...Object.fromEntries(FORECAST_HIDDEN_LAYERS.map((key) => [key, false])) });

const STEP_3H = 3 * 3600;

/**
 * Hores de la barra. A 2 m, com la del vent: d'hora en hora els dos primers dies i de tres en tres després. En alçada, de
 * tres en tres des del principi: el model que en té els nivells (ECMWF de 0,25°) només en dona aquestes, i d'hora en hora el
 * mapa es repetiria.
 */
export function temperatureTimelineSteps(level: TempLevel, nowSec: number, lastValidSec: number): number[] {
  if (level === 'surface') return windTimelineSteps(nowSec, lastValidSec);
  const steps: number[] = [];
  for (let t = Math.round(nowSec / STEP_3H) * STEP_3H; t <= lastValidSec; t += STEP_3H) steps.push(t);
  return steps.length > 0 ? steps : [Math.round(nowSec / STEP_3H) * STEP_3H];
}

/** El pas més proper a una hora: en canviar de nivell, la barra té unes altres hores i es queda a la que es mirava. */
export function nearestStepIndex(steps: ReadonlyArray<number>, sec: number): number {
  let best = 0;
  for (let i = 1; i < steps.length; i++) {
    if (Math.abs(steps[i] - sec) < Math.abs(steps[best] - sec)) best = i;
  }
  return best;
}

/** elevation=nan: la temperatura de la cel·la, com la pinta el mapa. De fàbrica, l'API la corregeix a l'alçada del punt. */
export const loadTemperatureSeries = (lat: number, lon: number, domains: string[], level: TempLevel): Promise<PlaceSeries> =>
  loadPlaceSeries(lat, lon, domains, TEMP_LEVEL_VARIABLE[level], { elevation: 'nan' });

/** Marge mínim de les columnes: amb un temps estable, un parell de graus no han de semblar un gran canvi. */
const MIN_COLUMN_SPAN_C = 10;
const LOWEST_COLUMN = 0.2;

/**
 * Alçada (0–1) de cada columna. El zero dels graus no vol dir res d'especial: la columna més baixa és la més freda d'aquests
 * dies i la més alta, la més càlida. Els graus els diu el color, el mateix del mapa.
 */
export function temperatureColumnLevels(series: ReadonlyArray<number | null>): Array<number | null> {
  const known = series.filter((c): c is number => c !== null);
  if (known.length === 0) return series.map(() => null);
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const span = Math.max(MIN_COLUMN_SPAN_C, hi - lo);
  const from = (lo + hi - span) / 2;
  return series.map((c) => (c === null ? null : LOWEST_COLUMN + (1 - LOWEST_COLUMN) * ((c - from) / span)));
}
