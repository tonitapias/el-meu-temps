// src/utils/rainForecast.ts
// La pluja prevista a 6 dies («Radar · 6 dies» amb la Pluja encesa): la precipitació dels mateixos models que la temperatura
// (utils/surfaceTemperature.ts), amb uns colors que no són els del radar. Aquí hi ha només la part pura: què es dibuixa al
// mapa, quines hores té la barra, quin fitxer toca a cada hora i de quin color és. La capa és a
// hooks/radar/useSurfaceTemperature.ts, amb el camp «rain».
import type { BaseLayerType, Overlays, OverlayToggleKey } from './radarPhysics';
import { loadPlaceSeries, type PlaceSeries } from './placeSeries';
import { lastThreeHourlySec } from './windField';

/** Pluja i neu juntes, en mm d'aigua. */
export const RAIN_FORECAST_VARIABLE = 'precipitation';

// --- Què es dibuixa ---

/** Amb la temperatura de fons, els 6 dies són els de la temperatura: tots dos camps de colors no es poden llegir alhora. */
const showsTemperature = (o: Overlays) => o.airmass && o.airmassSurface;
export const canShowRainForecast = (o: Overlays): boolean => o.precip && !showsTemperature(o);

/**
 * Les capes que amb la pluja prevista no es veuen: les que són d'ara mateix o d'ahir. La Pluja no hi és: és la prevista, però
 * la del radar també s'amaga (rainForecastOverlays).
 */
export const RAIN_FORECAST_HIDDEN_LAYERS: readonly OverlayToggleKey[] = ['lightning', 'night', 'nasaFires', 'nasaReal'];

/** El que es dibuixa a sota i a sobre: el mapa, les isobares, els noms i el relleu. Ni el radar ni cap satèl·lit, que són d'ara. */
export const rainForecastOverlays = (o: Overlays): Overlays => ({
  ...o,
  ...Object.fromEntries(RAIN_FORECAST_HIDDEN_LAYERS.map((key) => [key, false])),
  precip: false,
  satIR: false,
  hdMeteosat: false,
  hdGoes: false,
  hdHimawari: false,
  airmass: false
});

// --- Hores ---

const HOUR = 3600;
const STEP_3H = 3 * HOUR;

/** L'última hora que un model dona d'una en una hora des que comença la passada. */
function lastHourlySec(validTimes: ReadonlyArray<string>): number | null {
  let last: number | null = null;
  for (const v of validTimes) {
    const t = Date.parse(v) / 1000;
    if (Number.isNaN(t)) continue;
    if (last !== null && t - last > HOUR) break;
    last = t;
  }
  return last;
}

/**
 * Hores de la barra. Cada una és la pluja que cau fins a aquella hora, com a tota l'app (la de les 15 h, la de 14 a 15): per
 * això comença per l'hora en punt que ve. D'hora en hora mentre l'ECMWF de 9 km en dona (uns tres dies i mig) i de tres en
 * tres després, quan cada fitxer ja porta la mitjana de tres hores: així no queda cap estona sense mirar.
 */
export function rainTimelineSteps(nowSec: number, fineValidTimes: ReadonlyArray<string>, coarseValidTimes: ReadonlyArray<string>): number[] {
  const start = Math.ceil(nowSec / HOUR) * HOUR;
  const lastSec = lastThreeHourlySec(coarseValidTimes);
  if (lastSec === null || lastSec <= start) return [start];
  const hourlyEnd = Math.min(lastSec, lastHourlySec(fineValidTimes) ?? start);
  const steps = [start];
  for (let t = start + HOUR; t <= hourlyEnd; t += HOUR) steps.push(t);
  for (let t = (Math.floor(steps[steps.length - 1] / STEP_3H) + 1) * STEP_3H; t <= lastSec; t += STEP_3H) steps.push(t);
  return steps;
}

/** L'hora d'un fitxer i quantes hores de pluja porta. */
export interface RainPeriod { valid: string; hours: number }

/** Més enllà, un fitxer ja no diu a quina hora plou: l'ECMWF passa a donar-ne un cada 6 h. */
const MAX_PERIOD_HOURS = 3;

/**
 * El fitxer que porta la pluja d'aquella hora: el primer que s'acaba a l'hora demanada o després. El més proper (com amb la
 * temperatura) no val: a les 13 h seria el de les 12, que porta la pluja de 9 a 12. null si el model no hi arriba, o si és
 * d'abans de la passada: el primer fitxer és l'instant en què comença i encara no porta cap pluja.
 */
export function rainPeriodAt(validTimes: ReadonlyArray<string>, atSec: number): RainPeriod | null {
  let previous: number | null = null;
  for (const valid of validTimes) {
    const t = Date.parse(valid) / 1000;
    if (Number.isNaN(t)) continue;
    if (previous !== null && t >= atSec) {
      const hours = (t - previous) / HOUR;
      return previous < atSec && hours <= MAX_PERIOD_HOURS ? { valid, hours } : null;
    }
    if (t >= atSec) return null;
    previous = t;
  }
  return null;
}

/**
 * Fins a quants graus de latitud a la vista es dibuixa l'ECMWF de 9 km, que en dona d'hora en hora, i no el de 25 km, de tres en
 * tres. Molts més que amb la temperatura (FINE_GLOBAL_MAX_LAT_SPAN): on no plou, el fitxer gairebé no ocupa. Mesurat el
 * 24/12/2026, una hora són 120 KB amb la vista d'obertura del mòbil (zoom 5) i 170 KB amb la de l'ordinador.
 */
export const RAIN_FINE_MAX_LAT_SPAN = 20;

/**
 * Els mm de cada hora de l'API, que són mm/h. Dels models que en donen de tres en tres hores, l'API reparteix la suma a parts
 * iguals: la mateixa mitjana que pinta el mapa.
 */
export const loadRainSeries = (lat: number, lon: number, domains: string[]): Promise<PlaceSeries> =>
  loadPlaceSeries(lat, lon, domains, RAIN_FORECAST_VARIABLE, { elevation: 'nan' });

// --- Colors ---

/** Per sota d'això l'app no en diu pluja (el mateix llindar que la barra i els avisos del radar). */
export const RAIN_FORECAST_DRY = 0.1;

/** Sobre un mapa fosc o sobre un de clar. */
export type RainForecastTheme = 'dark' | 'light';
export const rainForecastThemeFor = (base: BaseLayerType): RainForecastTheme => (base === 'light' || base === 'relief' ? 'light' : 'dark');

type Rgba = readonly [r: number, g: number, b: number, a: number];

/*
 * Set graons, amb la vora marcada: el radar és difuminat i de cian a verd, groc i vermell; això, de violeta a rosa. Comprovat
 * amb OKLab (24/12/2026): cada graó és a 10 o més del veí (també amb daltonisme, 7 o més) i a 13 o més de qualsevol color del
 * radar. Sobre un mapa fosc, com més plou, més clar; sobre el Clar i el Relleu, al revés: amb els mateixos colors, la pluja
 * més forta s'hi perdia.
 */
export const RAIN_FORECAST_STEPS: ReadonlyArray<{ from: number; dark: Rgba; light: Rgba }> = [
  { from: 0.1, dark: [79, 70, 200, 0.62], light: [179, 168, 242, 0.8] },
  { from: 0.5, dark: [111, 80, 238, 0.8], light: [154, 130, 238, 0.88] },
  { from: 1, dark: [154, 96, 250, 0.9], light: [138, 92, 230, 0.94] },
  { from: 2, dark: [201, 122, 246, 0.95], light: [138, 55, 207, 0.97] },
  { from: 5, dark: [240, 149, 228, 0.98], light: [139, 31, 166, 1] },
  { from: 10, dark: [255, 184, 200, 1], light: [116, 16, 122, 1] },
  { from: 20, dark: [255, 224, 184, 1], light: [86, 10, 82, 1] }
];

const stepIndexOf = (mmPerHour: number): number => {
  let k = -1;
  while (k + 1 < RAIN_FORECAST_STEPS.length && mmPerHour >= RAIN_FORECAST_STEPS[k + 1].from) k++;
  return k;
};

/** Color sencer (sense transparència) d'una intensitat, per a la barra, la llegenda i el valor d'un punt; null, sec. */
export const rainForecastColor = (mmPerHour: number, theme: RainForecastTheme): string | null => {
  const k = stepIndexOf(mmPerHour);
  return k < 0 ? null : rainForecastLegendColors(theme)[k];
};

export const rainForecastLegendColors = (theme: RainForecastTheme): string[] =>
  RAIN_FORECAST_STEPS.map((step) => `rgb(${step[theme].slice(0, 3).join(', ')})`);

/**
 * Escala de la biblioteca (tipus "breakpoint": el color canvia a cada llindar). Per sota de 0,1 mm/h, transparent. Tria els
 * colors de «dark» o de «light» segons el paràmetre `dark` de l'adreça.
 */
export const rainForecastColorScale = () => {
  const colorsOf = (theme: RainForecastTheme) => [[0, 0, 0, 0], ...RAIN_FORECAST_STEPS.map((step) => [...step[theme]])] as [number, number, number, number][];
  return {
    type: 'breakpoint' as const,
    unit: 'mm/h',
    breakpoints: [0, ...RAIN_FORECAST_STEPS.map((step) => step.from)],
    colors: { light: colorsOf('light'), dark: colorsOf('dark') }
  };
};

export const RAIN_FORECAST_OPACITY = 0.92;

/**
 * Alçada (0–1) de la columna de la barra: per graons de pluja i no pels mm/h. Amb una escala lineal, entre 0,5 i 2 mm/h no es
 * veuria cap diferència al costat d'un xàfec de 20.
 */
export function rainColumnLevel(mmPerHour: number): number {
  const k = stepIndexOf(mmPerHour);
  if (k < 0) return 0.08;
  const from = RAIN_FORECAST_STEPS[k].from;
  const to = RAIN_FORECAST_STEPS[k + 1]?.from ?? from * 2;
  const within = Math.min(1, (mmPerHour - from) / (to - from));
  return Math.min(1, 0.16 + (0.84 * (k + within)) / RAIN_FORECAST_STEPS.length);
}
