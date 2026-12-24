// src/utils/detailHighlights.ts
// Què destaca ara a la pestanya Detall: les lectures que surten del normal van a dalt, amb la targeta sencera; la resta,
// a la llista compacta de sota. La temperatura no hi compta: sempre és la primera i sempre gran.
// Cada límit és, sempre que n'hi ha, el que el giny o el seu modal ja feien servir per avisar; els que no en tenien són a
// WEATHER_THRESHOLDS.DETAIL_HIGHLIGHT, amb la mesura que els justifica.
// DOCTRINA RISC ZERO: una lectura que falta no destaca mai.
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import type { DetailWidgetId } from '../components/detailWidgetIds';
import type { DetailReadings } from './detailReadings';
import { extractAqiData, getAqiLevel, isAqiAlertLevel } from './aqiLevel';
import { needsUVProtection } from './uvIndexUtils';
import { calculateSnowLevel } from './rules/winterRules';
import { isSnowAtAnyLevel } from './snowLevelText';

const { DETAIL_HIGHLIGHT, PRESSURE, DEW_POINT, CAPE } = WEATHER_THRESHOLDS;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Sobre la xifra arrodonida, la que es veu a la pantalla. */
const atLeast = (v: number | null | undefined, limit: number): boolean => isNum(v) && Math.round(v) >= limit;

const RULES: Record<Exclude<DetailWidgetId, 'temperature'>, (r: DetailReadings) => boolean> = {
  // El vent o les ratxes, de «vent fort» (força 7 de Beaufort) en amunt.
  wind: r => atLeast(r.windKmh, DETAIL_HIGHLIGHT.WIND) || atLeast(r.gustKmh, DETAIL_HIGHLIGHT.WIND),
  // El llindar de protecció de l'OMS.
  uv: r => isNum(r.uvIndex) && needsUVProtection(r.uvIndex),
  // Només amb boira confirmada: la visibilitat baixa del model sense confirmar no és de fiar (vegeu visibilityDisplay.ts).
  visibility: r => r.fog && r.visibility.meters !== null,
  // El nivell amb què el llum del giny ja avisa: «Dolenta» o pitjor.
  aqi: r => {
    const aqi = extractAqiData(r.aqiCurrent);
    return aqi !== null && isAqiAlertLevel(getAqiLevel(aqi));
  },
  // Els núvols descriuen el cel, no avisen de res.
  cloudLayers: () => false,
  // Pujant o baixant «ràpidament».
  pressure: r => isNum(r.pressureDelta) && Math.abs(r.pressureDelta) > PRESSURE.MODERATE,
  // «Molt opressiu». A partir de 18° (opressiu) a la costa destacaria gairebé tot l'estiu.
  dewPoint: r => atLeast(r.dewPoint, DEW_POINT.OPPRESSIVE),
  // El mínim per a risc de tempesta.
  cape: r => atLeast(r.cape, CAPE.MIN_STORM),
  // La neu a tocar: la cota, a menys de 500 m per sobre del lloc (o per sota). Amb inversió no hi ha cota (moltes nits
  // fredes d'hivern): només destaca si a més precipita, perquè sovint és pluja que es glaça en tocar terra.
  snowLevel: r => {
    if (!r.showSnowLevel) return false;
    if (r.snowInversion) return r.precipitating;
    const level = calculateSnowLevel(r.freezingLevel);
    if (level === null) return false;
    return isSnowAtAnyLevel(level) || (r.elevation !== null && level < r.elevation + DETAIL_HIGHLIGHT.SNOW_ABOVE_PLACE);
  },
};

export const isDetailHighlighted = (id: DetailWidgetId, readings: DetailReadings): boolean =>
  id !== 'temperature' && RULES[id](readings);

/** Reparteix els ginys entre «Destaca ara» i «La resta», sense canviar-ne l'ordre. La cota de neu, només si toca. */
export const splitDetailWidgets = (ids: readonly DetailWidgetId[], readings: DetailReadings): { highlighted: DetailWidgetId[]; rest: DetailWidgetId[] } => {
  const highlighted: DetailWidgetId[] = [];
  const rest: DetailWidgetId[] = [];
  for (const id of ids) {
    if (id === 'temperature' || (id === 'snowLevel' && !readings.showSnowLevel)) continue;
    (isDetailHighlighted(id, readings) ? highlighted : rest).push(id);
  }
  return { highlighted, rest };
};
