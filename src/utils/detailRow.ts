// src/utils/detailRow.ts
// Una fila de «La resta», la llista compacta del Detall: el valor principal del giny i, al costat, una segona dada curta
// (el nom del vent, la tendència de la pressió, la humitat…). Tot surt de les mateixes lectures, etiquetes i formats que la
// targeta sencera: la fila no diu res que la targeta no digui.
// DOCTRINA RISC ZERO: sense dada, «--» i cap segona dada.
import type { DetailWidgetId } from '../components/detailWidgetIds';
import type { DetailReadings } from './detailReadings';
import { TRANSLATIONS, type Language } from '../translations';
import { getWindDirectionText } from '../components/widgets/widgetHelpers';
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import { formatDecimal, type WeatherUnit } from './formatters';
import { getBeaufort } from './beaufort';
import { getUVCategory } from './uvIndexUtils';
import { formatVisibilityKm } from './visibilityDisplay';
import { VISIBILITY_LEVEL_LABEL, visibilityLevel } from './visibilityLevel';
import { AQI_TRANSLATIONS, extractAqiData, getAqiLevel } from './aqiLevel';
import { CLOUD_LEVEL_LABEL, cloudCoverLevel, effectiveCloudCoverNow } from './cloudCoverLevel';
import { PRESSURE_TREND_LABEL, classifyPressureTrend } from './pressureTrend';
import { calculateSnowLevel } from './rules/winterRules';
import { getSnowLevelText, isSnowAtAnyLevel } from './snowLevelText';

/** Els ginys que poden sortir a la llista: tots menys la temperatura, que sempre és gran. */
export type DetailRowId = Exclude<DetailWidgetId, 'temperature'>;

export interface DetailRow {
  value: string;
  note: string | null;
}

export interface DetailRowOptions {
  lang: Language;
  unit: WeatherUnit;
  /** L'aire encara pot arribar: «Carregant…», no «--». */
  aqiPending: boolean;
  /** La cota més baixa de les pròximes 48 h (buildSnowLevelWindow), la mateixa que diu el giny. */
  snowMin48h: number | null;
}

const NO_DATA: DetailRow = { value: '--', note: null };
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const fill = (template: string, value: string) => template.replace('{v}', value);
/** Les etiquetes dels ginys van en majúscules («MODERADA»); a la fila, «Moderada». */
const sentence = (s: string, lang: Language) => {
  const lower = s.toLocaleLowerCase(lang);
  return lower.charAt(0).toLocaleUpperCase(lang) + lower.slice(1);
};
/** «30 %», i «30%» en anglès (com el nom accessible de la targeta). */
const percent = (v: number, lang: Language) => `${Math.round(v)}${lang === 'en' ? '%' : ' %'}`;
const FEET_PER_METRE = 3.28084;

export const buildDetailRow = (id: DetailRowId, r: DetailReadings, { lang, unit, aqiPending, snowMin48h }: DetailRowOptions): DetailRow => {
  const tr = TRANSLATIONS[lang];
  const t = tr.detailTab;
  switch (id) {
    case 'wind': {
      if (!isNum(r.windKmh)) return NO_DATA;
      const dir = isNum(r.windDegrees) ? ` ${getWindDirectionText(r.windDegrees, lang)}` : '';
      // Les ratxes, amb la mateixa condició que el xip de la brúixola: només si passen de 5 km/h el vent mitjà.
      const gusty = isNum(r.gustKmh) && r.gustKmh > r.windKmh + 5;
      return {
        value: `${Math.round(r.windKmh)} km/h${dir}`,
        note: gusty ? fill(t.gusts, String(Math.round(r.gustKmh as number))) : getBeaufort(r.windKmh, lang).label,
      };
    }
    case 'uv':
      if (!isNum(r.uvIndex)) return NO_DATA;
      return { value: formatDecimal(r.uvIndex, lang), note: sentence(getUVCategory(r.uvIndex).label[lang], lang) };
    case 'visibility': {
      const { meters, bound } = r.visibility;
      if (meters === null) return NO_DATA;
      const safe = Math.max(0, meters);
      // Límit inferior («≥2 km» al giny): no se sap quina banda és, i no es diu.
      if (bound === 'min') return { value: fill(t.moreThan, `${formatVisibilityKm(safe, null, lang)} km`), note: null };
      const level = visibilityLevel(safe);
      // Una visibilitat baixa per pluja o neu, sense boira confirmada: la xifra sola, sense dir-ne boira.
      return { value: `${formatVisibilityKm(safe, bound, lang)} km`, note: level === 'fog' && !r.fog ? null : VISIBILITY_LEVEL_LABEL[lang][level] };
    }
    case 'aqi': {
      const aqi = extractAqiData(r.aqiCurrent);
      if (!aqi) return aqiPending ? { value: sentence(AQI_TRANSLATIONS[lang].loading, lang), note: null } : NO_DATA;
      return { value: sentence(AQI_TRANSLATIONS[lang][getAqiLevel(aqi)], lang), note: `AQI ${Math.round(aqi.value)}` };
    }
    case 'cloudLayers': {
      const cover = effectiveCloudCoverNow(r.cloudLow, r.cloudMid, r.cloudHigh);
      return cover === null ? NO_DATA : { value: percent(cover, lang), note: CLOUD_LEVEL_LABEL[lang][cloudCoverLevel(cover)] };
    }
    case 'pressure':
      if (!isNum(r.pressureHpa)) return NO_DATA;
      return {
        value: `${Math.round(r.pressureHpa)} hPa`,
        note: r.pressureDelta === null ? null : PRESSURE_TREND_LABEL[lang][classifyPressureTrend(r.pressureDelta)],
      };
    case 'dewPoint':
      // En °C sempre, com el giny.
      if (!isNum(r.dewPoint)) return NO_DATA;
      return { value: `${Math.round(r.dewPoint)}°`, note: isNum(r.humidity) ? fill(t.humidity, percent(r.humidity, lang)) : null };
    case 'cape': {
      if (!isNum(r.cape)) return NO_DATA;
      const { CAPE } = WEATHER_THRESHOLDS;
      // A la llista només hi arriba per sota del mínim de tempesta; per si de cas, l'etiqueta del giny.
      const value = r.cape < CAPE.WEAK ? t.capeStable : r.cape < CAPE.MIN_STORM ? t.capeWeak : tr.capeModerate;
      return { value, note: `CAPE ${Math.round(r.cape)}` };
    }
    case 'snowLevel': {
      if (r.snowInversion && isNum(r.freezingLevel)) return { value: getSnowLevelText(lang).inversion, note: sentence(getSnowLevelText(lang).inversionNote, lang) };
      const level = calculateSnowLevel(r.freezingLevel);
      if (level === null) return NO_DATA;
      const metres = (m: number) => (unit === 'F' ? `${Math.round(m * FEET_PER_METRE)} ft` : `${Math.round(m)} m`);
      // Una mínima de 0 m es diu amb paraules, com al giny («48 h: qualsevol cota»).
      const min = (m: number) => (isSnowAtAnyLevel(m)
        ? `48 h: ${getSnowLevelText(lang).anyLevelShort.toLocaleLowerCase(lang)}`
        : fill(t.snowMin, metres(m)));
      return {
        value: isSnowAtAnyLevel(level) ? getSnowLevelText(lang).anyLevel : metres(level),
        note: snowMin48h === null ? null : min(snowMin48h),
      };
    }
  }
};
