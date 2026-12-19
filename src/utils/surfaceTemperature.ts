// src/utils/surfaceTemperature.ts
// Masses d'aire en superfície: la temperatura a 2 m dels models, dibuixada al mapa del radar. Les dades són els
// fitxers .om que Open-Meteo publica al seu dipòsit obert d'AWS (sense quota de l'API, CORS obert). Aquí hi ha
// només la part pura: quin model, quin fitxer, quina hora i quins colors. La capa és a
// hooks/radar/useSurfaceTemperature.ts, i la biblioteca que llegeix els fitxers es baixa només en activar-la.
import * as z from 'zod/mini';
import { selectRegionalModel, type RegionalModel } from '../constants/regionalModels';
import { getAbsoluteColor } from './temperatureColors';
import { BAND_CENTERS } from './temperatureChart';

export const SPATIAL_BASE = 'https://openmeteo.s3.amazonaws.com/data_spatial';

// Carpeta del dipòsit (que és també el nom de domini de la biblioteca) de cada model HD de l'app.
// ICON-D2 no hi és: el dipòsit el publica en la seva graella nativa (dwd_icon_d2_native), que la biblioteca encara
// no sap llegir; a Alemanya es veu el global.
const HD_SPATIAL_DOMAIN: Partial<Record<RegionalModel['id'], string>> = {
  UKMO: 'ukmo_uk_deterministic_2km',
  METEOSWISS: 'meteoswiss_icon_ch2',
  KNMI: 'knmi_harmonie_arome_netherlands',
  ITALIA: 'italia_meteo_arpae_icon_2i',
  CHMI: 'chmi_aladin_cz_1km',
  GEOSPHERE_AT: 'geosphere_claef_austria',
  METNO: 'metno_nordic_pp',
  DMI: 'dmi_harmonie_arome_europe',
  AROME_HD: 'meteofrance_arome_france_hd',
  ALADIN_CE: 'chmi_aladin_central_europe_2km',
  HRDPS: 'cmc_gem_hrdps',
  HRRR: 'ncep_hrrr_conus',
  JMA: 'jma_msm'
};

export interface SurfaceTempModel {
  /** Carpeta del dipòsit i domini de la biblioteca. */
  domain: string;
  /** Nom per a la llegenda. */
  label: string;
}

// Global a sota de tot: omple el que l'HD no cobreix dins la vista. L'ECMWF IFS de 9 km, de prop, i el de 0,25°
// amb vistes més amples. El de 9 km és una graella gaussiana desada com una sola tira de punts, paral·lel a
// paral·lel: retallar-ne la vista només en retalla la latitud, i cada paral·lel es llegeix sencer, tota la volta al
// món (amb el Mediterrani a la vista, uns 2 MB). El de 0,25° és una graella regular i es retalla de debò.
export const GLOBAL_SURFACE_TEMP_MODEL: SurfaceTempModel = { domain: 'ecmwf_ifs', label: 'ECMWF' };
export const COARSE_GLOBAL_SURFACE_TEMP_MODEL: SurfaceTempModel = { domain: 'ecmwf_ifs025', label: 'ECMWF' };

export interface SurfaceTempModels {
  global: SurfaceTempModel;
  coarse: SurfaceTempModel;
  hd: SurfaceTempModel | null;
}

/** Models de la capa per al lloc consultat: els globals sempre, i l'HD de l'app si n'hi ha i se sap llegir. */
export const surfaceTempModelsFor = (lat: number, lon: number): SurfaceTempModels => {
  const regional = selectRegionalModel(lat, lon);
  const domain = regional ? HD_SPATIAL_DOMAIN[regional.id] : undefined;
  return {
    global: GLOBAL_SURFACE_TEMP_MODEL,
    coarse: COARSE_GLOBAL_SURFACE_TEMP_MODEL,
    hd: regional && domain ? { domain, label: regional.label } : null
  };
};

// Què es llegeix segons la vista. El que es baixa creix amb la zona i la resolució del model: un HD d'1–2 km amb
// tot el seu domini a la vista són uns 3 MB per hora, per a un detall que a aquest zoom no es veu. La vista inicial
// del radar (zoom 7) fa uns 5 graus quadrats al mòbil i uns 25 a l'ordinador: l'HD es veu fins al zoom 5 al mòbil i
// fins al 6 aproximadament a l'ordinador. El global de 9 km, fins a 6 graus de latitud (zoom 6 al mòbil, 7 a
// l'ordinador).
export const HD_MAX_VIEW_DEG2 = 150;
export const FINE_GLOBAL_MAX_LAT_SPAN = 6;

type ViewBounds = readonly [west: number, south: number, east: number, north: number];

/** Mida de la vista en graus quadrats (oest, sud, est, nord). */
export const viewAreaDeg2 = ([w, s, e, n]: ViewBounds): number => Math.max(0, e - w) * Math.max(0, n - s);

/** Models que es dibuixen amb aquesta vista: l'HD i el global de 9 km només de prop. */
export const surfaceTempTiersFor = (models: SurfaceTempModels, view: ViewBounds): { global: SurfaceTempModel; hd: SurfaceTempModel | null } => ({
  global: view[3] - view[1] <= FINE_GLOBAL_MAX_LAT_SPAN ? models.global : models.coarse,
  hd: viewAreaDeg2(view) <= HD_MAX_VIEW_DEG2 ? models.hd : null
});

// latest.json de cada model: la passada més nova i les hores que té.
export const SpatialLatestSchema = z.object({
  reference_time: z.string(),
  valid_times: z.array(z.string()).check(z.minLength(1)),
  // Variables de la passada (el mapa de vent hi mira si un model té ratxes).
  variables: z.optional(z.array(z.string()))
});
export type SpatialLatest = z.infer<typeof SpatialLatestSchema>;

export const spatialLatestUrl = (domain: string) => `${SPATIAL_BASE}/${domain}/latest.json`;

// Una hora del model val per a fotogrames fins a mitja hora i escaig de distància; més enllà del que cobreix la
// passada (p. ex. un fotograma d'abans que comenci), no se'n dibuixa cap.
const MAX_VALID_DISTANCE_MS = 90 * 60 * 1000;

/** Hora vàlida del model més propera a un instant (en segons), o null si totes queden lluny. */
export const nearestValidTime = (validTimes: ReadonlyArray<string>, atSec: number): string | null => {
  const target = atSec * 1000;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const v of validTimes) {
    const t = Date.parse(v);
    if (Number.isNaN(t)) continue;
    const distance = Math.abs(t - target);
    if (distance < bestDistance) {
      best = v;
      bestDistance = distance;
    }
  }
  return best !== null && bestDistance <= MAX_VALID_DISTANCE_MS ? best : null;
};

const pad = (n: number) => String(n).padStart(2, '0');

/** Fitxer .om d'una hora d'una passada: …/{domini}/2026/12/09/0900Z/2026-12-09T1600.om */
export const spatialFileUrl = (domain: string, referenceTime: string, validTime: string): string => {
  const run = new Date(referenceTime);
  const valid = new Date(validTime);
  const runPath = `${run.getUTCFullYear()}/${pad(run.getUTCMonth() + 1)}/${pad(run.getUTCDate())}/${pad(run.getUTCHours())}${pad(run.getUTCMinutes())}Z`;
  const validName = `${valid.getUTCFullYear()}-${pad(valid.getUTCMonth() + 1)}-${pad(valid.getUTCDate())}T${pad(valid.getUTCHours())}${pad(valid.getUTCMinutes())}`;
  return `${SPATIAL_BASE}/${domain}/${runPath}/${validName}.om`;
};

// --- Colors: la paleta absoluta de l'app (temperatureColors.ts), contínua com als gràfics ---
// Cada banda té el seu color net al centre (BAND_CENTERS) i entremig es fon. Als extrems, que l'app gairebé no
// mostra però el mapa sí (cims a l'hivern, deserts a l'estiu), dos tons més de la mateixa família.
export const SURFACE_TEMP_STOPS: ReadonlyArray<{ celsius: number; color: string }> = [
  { celsius: -25, color: '#6366f1' },
  ...BAND_CENTERS.map((c) => ({ celsius: c, color: getAbsoluteColor(c) })),
  { celsius: 44, color: '#be123c' }
];

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Color (r, g, b) d'una temperatura, fos entre les parades i enganxat als extrems. */
export const surfaceTempRgb = (celsius: number): [number, number, number] => {
  const stops = SURFACE_TEMP_STOPS;
  if (celsius <= stops[0].celsius) return hexToRgb(stops[0].color);
  for (let i = 1; i < stops.length; i++) {
    if (celsius <= stops[i].celsius) {
      const a = stops[i - 1];
      const b = stops[i];
      const f = (celsius - a.celsius) / (b.celsius - a.celsius);
      const ca = hexToRgb(a.color);
      const cb = hexToRgb(b.color);
      return [0, 1, 2].map((k) => Math.round(ca[k] + (cb[k] - ca[k]) * f)) as [number, number, number];
    }
  }
  return hexToRgb(stops[stops.length - 1].color);
};

const SCALE_MIN = -30;
const SCALE_MAX = 46;
const SCALE_STEP = 0.5;

/**
 * Escala de la biblioteca (tipus "rgba": colors repartits a parts iguals entre min i max). Un color cada mig grau,
 * calculat amb surfaceTempRgb: la biblioteca només ha de triar el més proper.
 */
export const surfaceTempColorScale = () => {
  const colors: [number, number, number, number][] = [];
  for (let c = SCALE_MIN; c < SCALE_MAX; c += SCALE_STEP) {
    const [r, g, b] = surfaceTempRgb(c + SCALE_STEP / 2);
    colors.push([r, g, b, 1]);
  }
  return { type: 'rgba' as const, unit: '°C', min: SCALE_MIN, max: SCALE_MAX, colors };
};

// Llegenda: degradat de -20 a 40 °C amb les marques que es llegeixen.
export const SURFACE_TEMP_LEGEND_MIN = -20;
export const SURFACE_TEMP_LEGEND_MAX = 40;
export const SURFACE_TEMP_LEGEND_TICKS = [-20, -10, 0, 10, 20, 30, 40] as const;

export const surfaceTempLegendGradient = (): string => {
  const span = SURFACE_TEMP_LEGEND_MAX - SURFACE_TEMP_LEGEND_MIN;
  const stops: string[] = [];
  for (let c = SURFACE_TEMP_LEGEND_MIN; c <= SURFACE_TEMP_LEGEND_MAX; c += 5) {
    const [r, g, b] = surfaceTempRgb(c);
    stops.push(`rgb(${r},${g},${b}) ${Number((((c - SURFACE_TEMP_LEGEND_MIN) / span) * 100).toFixed(2))}%`);
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
};

/** Opacitat de la capa: deixa intuir el relleu i les ciutats del mapa base sense apagar els colors. */
export const SURFACE_TEMP_OPACITY = 0.82;

/*
 * Pluja sobre la temperatura. Amb la paleta habitual del radar (NEXRAD) la pluja feble és cian i blava i la moderada
 * verda: sobre la temperatura es confonia amb els colors de 0 a 15 °C. Mentre la temperatura en superfície és activa,
 * el radar es demana en grisos (esquema 0 de LibreWXR: el gris diu els dBZ) i es pinta amb una rampa que la paleta de
 * temperatures no fa servir: blanc translúcid, més opac com més plou, i rosa i magenta als nuclis forts (el magenta
 * també és el capdamunt de la paleta habitual). El blanc translúcid encara deixa veure la temperatura de sota la pluja
 * feble, que és la que diu si pot ser neu.
 */
export const RADAR_SCHEME_NEXRAD = 6;
export const RADAR_SCHEME_DBZ = 0;

/**
 * Gris de l'esquema 0 = dBZ + 34. Mesurat el 2026-12-09 amb tessel·les de LibreWXR sobre Europa, comparant els mateixos
 * píxels amb l'esquema 6 (10 dBZ → 44–45, 20 → 54–55, 30 → 63–66).
 */
export const RADAR_DBZ_GREY_OFFSET = 34;

type Rgba = readonly [r: number, g: number, b: number, a: number];

export const RAIN_OVER_TEMP_STOPS: ReadonlyArray<{ dbz: number; rgba: Rgba }> = [
  { dbz: 4, rgba: [255, 255, 255, 0] },
  { dbz: 12, rgba: [255, 255, 255, 0.5] },
  { dbz: 22, rgba: [255, 255, 255, 0.7] },
  { dbz: 32, rgba: [255, 255, 255, 0.88] },
  { dbz: 38, rgba: [255, 255, 255, 0.95] },
  { dbz: 44, rgba: [240, 171, 252, 1] },
  { dbz: 52, rgba: [217, 70, 239, 1] },
  { dbz: 60, rgba: [134, 25, 143, 1] }
];

const rgbaCss = ([r, g, b, a]: Rgba) => `rgba(${r},${g},${b},${a})`;

/** Color de la pluja (rampa de sobre la temperatura) per a uns dBZ, fos entre les parades i enganxat als extrems. */
export const rainOverTempRgba = (dbz: number): Rgba => {
  const stops = RAIN_OVER_TEMP_STOPS;
  if (dbz <= stops[0].dbz) return stops[0].rgba;
  for (let i = 1; i < stops.length; i++) {
    if (dbz <= stops[i].dbz) {
      const a = stops[i - 1];
      const b = stops[i];
      const f = (dbz - a.dbz) / (b.dbz - a.dbz);
      const mix = (k: number) => a.rgba[k] + (b.rgba[k] - a.rgba[k]) * f;
      return [Math.round(mix(0)), Math.round(mix(1)), Math.round(mix(2)), Math.round(mix(3) * 100) / 100];
    }
  }
  return stops[stops.length - 1].rgba;
};

/**
 * Pintura de Mapbox per a les tessel·les en grisos: el canal vermell (0–1) × 255 − 34 dona els dBZ, i la rampa va per
 * dBZ. La interpolació lineal entre píxels és interpolació de dBZ, i per això la pluja continua suau.
 */
export const rainOverTempPaint = () => ({
  'raster-color-mix': [255, 0, 0, -RADAR_DBZ_GREY_OFFSET] as [number, number, number, number],
  'raster-color-range': [0, 64] as [number, number],
  'raster-color': [
    'interpolate', ['linear'], ['raster-value'],
    ...RAIN_OVER_TEMP_STOPS.flatMap(({ dbz, rgba }) => [dbz, rgbaCss(rgba)])
  ]
});

/** Llegenda: els mateixos 13 passos de 5 a 65 dBZ que les altres paletes del radar. */
export const RAIN_OVER_TEMP_LEGEND_COLORS: string[] = Array.from({ length: 13 }, (_, i) => rgbaCss(rainOverTempRgba(5 + i * 5)));
