// src/utils/radarReality.ts
//
// Les decisions de l'avís "el radar veu pluja que la previsió no té" (RadarRealityBanner, useRadarRealityCheck):
// quan avisar, com de forta és la pluja, si és un ruixat aïllat o una zona àmplia i si la previsió l'esperava una
// mica més tard (la pluja s'ha avançat) o gens. I, quan el radar la veu de manera continuada, quina icona i quina
// etiqueta porta la targeta d'Ara (radarNowWeatherCode).
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import { surfacePrecipType } from './rules/winterRules';

// Llindars conservadors: només avisem quan el radar detecta un eco clar (per sobre del soroll de fons) i el model
// prediu pràcticament zero. Evita falsos positius per petites diferències residuals entre fonts.
export const RADAR_MM_H_THRESHOLD = 0.5;
export const MODEL_MM_H_THRESHOLD = 0.2;
/**
 * Un cop confirmada (isRadarRainConfirmed), la pluja del radar s'hi queda mentre la darrera imatge en vegi almenys
 * aquesta: una imatge una mica més feble que RADAR_MM_H_THRESHOLD no fa anar i venir la icona ni l'avís.
 */
export const RADAR_EXIT_MM_H_THRESHOLD = 0.2;

/** Radi on es mira si la pluja és un ruixat aïllat o una zona àmplia. */
export const RAIN_EXTENT_RADIUS_KM = 10;
/** Per sota d'aquesta fracció del cercle amb pluja, és un ruixat aïllat; a partir de la segona, una zona àmplia. */
const LOCAL_MAX_FRACTION = 0.3;
const WIDE_MIN_FRACTION = 0.6;

/** Hores de previsió (després de l'actual) on es busca la pluja que s'hauria avançat. */
export const RAIN_LOOKAHEAD_HOURS = 3;

export type RadarRainIntensity = 'light' | 'moderate' | 'heavy';
export type RainExtent = 'local' | 'wide';

/**
 * Amb els mateixos llindars que el codi del temps (precipitationRules: forta per sobre de 4 mm/h, moderada des d'1,5).
 * És el graó del radar, no el que cau segur: l'avís i l'etiqueta de la targeta en diuen un marge («de feble a moderada»,
 * «de moderada a forta»; RadarRealityBanner i radarWmo). LibreWXR fa servir el màxim de tota la columna d'aire i, contra
 * pluviòmetres (26 hores del 13 al 22-12-2026, uns 2.000 casos amb pluja), quan el radar passava de 4 mm/h també en queien
 * més de 4 l'11 % de les vegades a Europa i el 37 % als EUA; 1,5 o més, el 58 % i el 70 %.
 */
export const radarRainIntensity = (mmPerHour: number): RadarRainIntensity => {
    const { MODERATE, HEAVY } = WEATHER_THRESHOLDS.PRECIPITATION;
    if (mmPerHour > HEAVY) return 'heavy';
    if (mmPerHour >= MODERATE) return 'moderate';
    return 'light';
};

/** Null entre els dos llindars (o sense dada): no diem res de l'extensió. */
export const rainExtent = (rainFraction: number | null): RainExtent | null => {
    if (rainFraction === null) return null;
    if (rainFraction < LOCAL_MAX_FRACTION) return 'local';
    if (rainFraction >= WIDE_MIN_FRACTION) return 'wide';
    return null;
};

/**
 * La primera de les properes RAIN_LOOKAHEAD_HOURS hores en què la previsió porta pluja ("01:00"), o null. `hours` és
 * la sèrie horària de l'app a partir de l'hora actual (chartData24h: la primera és "ara", com a l'evolució horària),
 * amb l'hora local del lloc al text; la pluja de cada hora en mm (= mm/h).
 */
export const firstForecastRainHour = (
    hours: ReadonlyArray<{ time: string; precip: number | null }> | null | undefined
): string | null => {
    const next = hours?.slice(1, 1 + RAIN_LOOKAHEAD_HOURS) ?? [];
    const hit = next.find((h) => typeof h.precip === 'number' && h.precip >= MODEL_MM_H_THRESHOLD);
    return hit && hit.time.length >= 16 ? hit.time.slice(11, 16) : null;
};

/**
 * La pluja que veu el radar és prou segura per canviar la icona d'ara: la veu (RADAR_MM_H_THRESHOLD) a les dues darreres
 * imatges (LibreWXR en publica una cada 10 min), no en un eco solt. Un cop confirmada, s'hi queda mentre la darrera en
 * vegi almenys RADAR_EXIT_MM_H_THRESHOLD. `previousMmPerHour` null = no hi ha imatge anterior o no s'ha pogut llegir.
 */
export const isRadarRainConfirmed = (
    wasConfirmed: boolean,
    latestMmPerHour: number,
    previousMmPerHour: number | null
): boolean => {
    if (latestMmPerHour < RADAR_EXIT_MM_H_THRESHOLD) return false;
    if (wasConfirmed) return true;
    return latestMmPerHour >= RADAR_MM_H_THRESHOLD && previousMmPerHour !== null && previousMmPerHour >= RADAR_MM_H_THRESHOLD;
};

/** La pluja confirmada que el radar veu i la previsió no té: la que porta la targeta d'Ara (radarNowWeatherCode). */
export interface RadarNowReading {
    mmPerHour: number;
    rainFraction: number | null;
}

// Codis WMO per intensitat (light, moderate, heavy), amb les etiquetes de sempre (translations: wmo).
const RAIN_CODES: Record<RadarRainIntensity, number> = { light: 61, moderate: 63, heavy: 65 };
const SHOWER_CODES: Record<RadarRainIntensity, number> = { light: 80, moderate: 81, heavy: 82 };
const SLEET_CODES: Record<RadarRainIntensity, number> = { light: 68, moderate: 69, heavy: 69 };
const SNOW_CODES: Record<RadarRainIntensity, number> = { light: 71, moderate: 73, heavy: 75 };

/**
 * El codi de temps d'ara segons el radar, per a la icona i l'etiqueta de la targeta (quan el radar veu precipitació
 * confirmada i la previsió no). Pluja, aiguaneu o neu amb la regla de la neu del motor (surfacePrecipType: temperatura
 * crua a 2 m, la isoterma amb què decideix el motor i l'altitud); la intensitat, la de l'avís (radarRainIntensity), perquè
 * la icona i l'avís diguin el mateix (l'etiqueta, amb el mateix marge: radarWmo). Un ruixat aïllat (rainExtent 'local') és un ruixat (80-82).
 * null = la icona no es toca: amb inversió (pot ser pluja que es glaça, neu o totes dues), o sense temperatura o isoterma.
 * Mai tempesta: el radar sol no ho pot dir.
 */
export const radarNowWeatherCode = (
    mmPerHour: number,
    rainFraction: number | null,
    temp: number | null | undefined,
    freezingLevel: number | null | undefined,
    elevation: number
): number | null => {
    if (typeof temp !== 'number' || !Number.isFinite(temp)) return null;
    if (typeof freezingLevel !== 'number' || !Number.isFinite(freezingLevel)) return null;
    const type = surfacePrecipType(temp, freezingLevel, elevation);
    if (type === 'inversion') return null;
    const intensity = radarRainIntensity(mmPerHour);
    if (type === 'snow') return SNOW_CODES[intensity];
    if (type === 'sleet') return SLEET_CODES[intensity];
    return (rainExtent(rainFraction) === 'local' ? SHOWER_CODES : RAIN_CODES)[intensity];
};
