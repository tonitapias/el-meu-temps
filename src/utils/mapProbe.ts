// src/utils/mapProbe.ts
// Un toc al mapa amb la capa de temperatura o al mapa de vent: el valor d'aquell punt, llegit de les mateixes dades
// que pinten els colors (sense baixar res més). Aquí hi ha la part pura: què es llegeix i com es diu.
import { getCardinalLabel } from './astronomyMath';
import { formatDecimal, formatTemp, type WeatherUnit } from './formatters';
import { RAIN_FORECAST_DRY } from './rainForecast';
import { sampleSpeed, sampleWind, type SpeedGrid, type WindGrid } from './windField';
import type { Language } from '../translations';
import { TEMP_LEVEL_HPA, type TempLevel } from './surfaceTemperature';

export type MapProbeValue =
  // level: a 2 m (sense, o 'surface'), a 850 hPa ('mid') o a 500 hPa ('upper').
  | { kind: 'temperature'; celsius: number; label: string; validSec: number; level?: TempLevel }
  // La pluja prevista: la mitjana de les `hours` hores que s'acaben a validSec.
  | { kind: 'rain'; mmPerHour: number; label: string; validSec: number; hours: number }
  // hpa: el corrent en jet (el vent d'aquest nivell); sense, el vent a 10 m.
  | { kind: 'wind'; kmh: number; fromDeg: number | null; gust: boolean; label: string; validSec: number; hpa?: number };

export type MapProbeKind = MapProbeValue['kind'];

/**
 * Una lectura: el valor; null si en aquest punt no hi ha dada (fora dels models); undefined si ara no es pot llegir
 * (la capa encara carrega): llavors l'etiqueta es queda com estava.
 */
export type MapProbeSample = MapProbeValue | null | undefined;

/** D'on ve el vent (graus, 0 = nord, 90 = est) a partir de u (cap a l'est) i v (cap al nord). */
export const windFromDeg = (u: number, v: number): number => ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;

/**
 * Una capa del model que es veu: el seu fitxer (amb la variable), el model, l'hora i el nivell de la temperatura o, de la pluja,
 * quantes hores porta. `look`, de quins colors és: dues capes amb un altre look no es barregen.
 */
export interface TempLayerRef { omUrl: string; label: string; validSec: number; level?: TempLevel; hours?: number; look?: string }

/**
 * Temperatura en un punt: de la primera capa (de dalt a baix: l'HD, el global) que hi té dada. `read` és el
 * getValueFromLatLong de la biblioteca, que llegeix les dades ja carregades per pintar-la: falla si encara no n'hi ha i
 * dona NaN tant fora del model com mentre torna a llegir el fitxer per a una zona nova (la vista ha sortit de la
 * llegida: Mapbox continua pintant les rajoles d'abans, però la biblioteca ja no en té les dades). Com que el global
 * cobreix tot el món, sense cap valor és que encara no se sap (undefined): l'etiqueta diu «Carregant…» i es torna a
 * llegir quan la capa acaba de carregar.
 */
export async function sampleTemperature(
  layers: TempLayerRef[],
  read: (omUrl: string) => Promise<{ value: number }>
): Promise<MapProbeSample> {
  for (const layer of layers) {
    try {
      const { value } = await read(layer.omUrl);
      if (Number.isFinite(value)) {
        return { kind: 'temperature', celsius: value, label: layer.label, validSec: layer.validSec, ...(layer.level && layer.level !== 'surface' ? { level: layer.level } : {}) };
      }
    } catch {
      // Encara sense dades d'aquesta capa (acaba d'arribar): la de sota.
    }
  }
  return undefined;
}

/** La pluja prevista en un punt, amb la mateixa regla que sampleTemperature. */
export async function sampleRain(layers: TempLayerRef[], read: (omUrl: string) => Promise<{ value: number }>): Promise<MapProbeSample> {
  for (const { omUrl, label, validSec, hours = 1 } of layers) {
    try {
      const { value } = await read(omUrl);
      if (Number.isFinite(value)) return { kind: 'rain', mmPerHour: Math.max(0, value), label, validSec, hours };
    } catch {
      // Encara sense dades d'aquesta capa.
    }
  }
  return undefined;
}

interface ShownGrid<G> { grid: G; label: string; validSec: number }

/**
 * Vent en un punt de les graelles que es veuen al mapa de vent: la velocitat del vent mitjà (o la ratxa, si els colors
 * són de ratxes; o el jet, amb el seu nivell), d'on ve (de les partícules) i el model i l'hora dels colors, els de la
 * llegenda.
 */
export function sampleShownWind(
  shown: { wind: ShownGrid<WindGrid>; colors: ShownGrid<WindGrid | SpeedGrid>; hpa?: number } | null,
  lat: number,
  lon: number
): MapProbeValue | null {
  if (!shown) return null;
  const uv = [0, 0];
  const hasWind = sampleWind(shown.wind.grid, lon, lat, uv);
  const fromDeg = hasWind ? windFromDeg(uv[0], uv[1]) : null;
  const { grid, label, validSec } = shown.colors;
  if ('speed' in grid) {
    const gust = sampleSpeed(grid, lon, lat);
    return Number.isFinite(gust) ? { kind: 'wind', kmh: Math.max(0, gust) * 3.6, fromDeg, gust: true, label, validSec } : null;
  }
  if (!hasWind) return null;
  return { kind: 'wind', kmh: Math.hypot(uv[0], uv[1]) * 3.6, fromDeg, gust: false, label, validSec, ...(shown.hpa ? { hpa: shown.hpa } : {}) };
}

/** «1,2 mm/h», o la paraula de l'idioma per a sec si no arriba a 0,1. */
export const rainText = (mmPerHour: number, lang: Language, dryWord: string): string =>
  mmPerHour < RAIN_FORECAST_DRY ? dryWord : `${mmPerHour >= 9.95 ? Math.round(mmPerHour) : formatDecimal(mmPerHour, lang)} mm/h`;

/** L'estona que cobreix la pluja prevista: «14:00–15:00». */
export const rainPeriodText = (validSec: number, hours: number, formatTime: (sec: number) => string): string =>
  `${formatTime(validSec - hours * 3600)}–${formatTime(validSec)}`;

/** El número gran de l'etiqueta: «8°», «23 km/h» o «1,2 mm/h», amb les unitats de l'app per a la temperatura. */
export const probeMainText = (value: MapProbeValue, unit: WeatherUnit, lang: Language = 'ca', dryWord = ''): string =>
  value.kind === 'temperature' ? `${formatTemp(value.celsius, unit)}°`
    : value.kind === 'rain' ? rainText(value.mmPerHour, lang, dryWord) : `${Math.round(value.kmh)} km/h`;

/**
 * La línia de sota: de quin model i de quina hora és (com a la llegenda) i, del vent, d'on ve i si és la ratxa; de la
 * temperatura en alçada i del jet, el nivell. «AROME HD · 20:00», «500 hPa · ECMWF · 21:00», «NO · AROME · 20:00»,
 * «Ratxa · NO · ARPEGE · 20:00», «250 hPa · O · ECMWF · 18:00».
 */
export const probeSubText = (value: MapProbeValue, time: string, lang: Language, gustWord: string): string => {
  const parts: string[] = [];
  const hpa = value.kind === 'temperature' ? (value.level ? TEMP_LEVEL_HPA[value.level] : undefined) : value.kind === 'wind' ? value.hpa : undefined;
  if (hpa) parts.push(`${hpa} hPa`);
  if (value.kind === 'wind') {
    if (value.gust) parts.push(gustWord);
    if (value.fromDeg !== null) parts.push(getCardinalLabel(value.fromDeg, lang));
  }
  parts.push(value.label, time);
  return parts.join(' · ');
};
