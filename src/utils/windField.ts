// src/utils/windField.ts
// Mapa de vent propi (pestanya Vent del radar): el vent a 10 m dels models d'Open-Meteo (el mateix dipòsit obert que
// la temperatura en superfície i les isobares), pintat com un camp de colors de velocitat i com a partícules que es
// mouen amb el vent. Aquí només hi ha la part pura: quin model es llegeix, la graella llegida, com se'n treu el vent
// en un punt, els colors i què es dibuixa a cada rajola. La capa és a hooks/radar/useWindField.ts i les partícules a
// hooks/radar/windParticles.ts.
import type { Bounds } from './isobars';
import type { Overlays } from './radarPhysics';

/** Graella regular lat/lon llegida d'una zona, fila 0 al sud. */
export interface GridGeometry {
  nx: number;
  ny: number;
  /** Centre de la cel·la (0, 0), la del sud-oest. Una zona que creua els 180° continua comptant: de 161 a 209, p. ex. */
  lon0: number;
  lat0: number;
  dx: number;
  dy: number;
}

/** Vent llegit d'una zona: components en m/s. */
export interface WindGrid extends GridGeometry {
  u: Float32Array;
  v: Float32Array;
}

/** Una velocitat per cel·la (m/s): les ratxes. */
export interface SpeedGrid extends GridGeometry {
  speed: Float32Array;
}

/**
 * Què es veu al mapa de vent: el vent mitjà a 10 m, les ratxes (colors de la ratxa, partícules amb el vent) o el
 * corrent en jet (el vent a JET_HPA hPa, colors i partícules).
 */
export type WindColorMode = 'wind' | 'gusts' | 'jet';

// --- Corrent en jet ---
// El vent a 250 hPa (uns 10.500 m): el nivell de referència dels mapes de jet, on hi ha el nucli del jet polar a
// l'hivern i on arriba el subtropical. Només l'ECMWF de 0,25° (el mateix fitxer que les isohipses i la temperatura en
// alçada, cada 3 hores i fins a 6 dies): el jet fa milers de quilòmetres i 25 km de graella hi sobren.
export const JET_HPA = 250;
/**
 * Zoom fins al qual s'allunya la càmera en triar el jet (i al qual s'obre el mapa de vent si el tenies triat): un jet
 * fa milers de quilòmetres, i més a prop es veuria una franja d'un sol color.
 */
export const JET_MAX_ZOOM = 3;
/**
 * Les partícules del jet van més a poc a poc que el vent (velocitat a la pantalla d'un vent de `ms`/3): a 250 km/h,
 * amb la mateixa escala que el vent de 10 m, travessaven la pantalla en un segon i no es veia el dibuix del corrent.
 */
export const JET_PARTICLE_SPEED_SCALE = 1 / 3;

// --- Què es veu al mapa de vent ---
/**
 * Capes del mapa amb la pestanya Vent: el vent ocupa el lloc del temps. Els colors del vent tapen el mapa (86 %
 * d'opacitat), així que fora tot el que quedaria a sota o s'hi barrejaria: pluja, llamps, núvols, masses d'aire, foto
 * de la NASA, la nit i els focs. Queden les isobares, els noms i el relleu, com l'usuari els té (el menú del vent només
 * mostra aquests tres). Les preferències desades no canvien: en tornar al radar, hi són.
 */
export const windViewOverlays = (o: Overlays): Overlays => ({
  ...o,
  precip: false,
  lightning: false,
  satIR: false,
  hdMeteosat: false,
  hdGoes: false,
  hdHimawari: false,
  airmass: false,
  nasaReal: false,
  night: false,
  nasaFires: false
});

// --- Quin model: el més fi que encara valgui la pena a aquest zoom ---
// Què es baixa no depèn tant de la vista com de la resolució del model: a la vista inicial del radar (zoom 7), una
// hora de l'AROME HD d'1,3 km eren 1,2 MB, i a aquest zoom cada cel·la fa menys de 2 px. Per això cada model es fa
// servir només quan les seves cel·les fan almenys MIN_CELL_PX píxels de pantalla, i si cobreix tota la vista; si no,
// el següent, més gruixut. Amb l'AROME: l'HD a partir del zoom 7,7, el de 2,5 km a partir del 6,4, l'ARPEGE de 10
// km (Europa) a partir del 4,4 i, més enllà, l'ECMWF de 0,25°.
export interface WindTier {
  /** Carpeta del dipòsit i domini de la biblioteca. */
  domain: string;
  /** Nom per a la llegenda. */
  label: string;
  /** Mida de la cel·la (graus de longitud). */
  cellDeg: number;
  /** Zona que cobreix el model (oest, sud, est, nord); null, tot el món. */
  area: Bounds | null;
}

export const MIN_CELL_PX = 3;

/** Píxels de pantalla (CSS) que fa una cel·la de `cellDeg` graus de longitud a un zoom de Mapbox. */
export const cellPxAt = (cellDeg: number, zoom: number): number => (cellDeg * 512 * 2 ** zoom) / 360;

const containsBounds = (outer: Bounds, inner: Bounds) =>
  inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];

/**
 * Model que es llegeix per a una vista: dels models (del més fi al més gruixut, l'últim global), el primer amb cel·les
 * prou grans a aquest zoom i que cobreix tota la vista. L'últim, si cap no hi encaixa.
 */
export function pickWindTier(tiers: ReadonlyArray<WindTier>, view: Bounds, zoom: number): WindTier {
  return tiers[pickWindTierIndex(tiers, view, zoom)];
}

/**
 * Zoom amb què es tria el model. Amb el mapa inclinat (el relleu 3D el posa a 60°), la vista arriba fins a l'horitzó:
 * la zona és molt més gran i, lluny, cada cel·la fa pocs píxels. Amb el zoom del centre es triava l'AROME HD per a
 * tota aquesta zona (1.266 × 627 cel·les, 18 s de lectura, i mentrestant la franja del fons sense colors). A 60°,
 * un zoom menys: l'AROME de 2,5 km, una quarta part de cel·les, que a prop encara fa unes cel·les de 4 px.
 */
export const windTierZoom = (zoom: number, pitchDeg: number): number => zoom - Math.max(0, Math.min(pitchDeg, 85)) / 60;

/** Com pickWindTier, però la posició a la llista (des d'on es busca un model que tingui l'hora, resolveTierForTime). */
export function pickWindTierIndex(tiers: ReadonlyArray<WindTier>, view: Bounds, zoom: number): number {
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    if (cellPxAt(tier.cellDeg, zoom) < MIN_CELL_PX) continue;
    if (tier.area && !containsBounds(tier.area, view)) continue;
    return i;
  }
  return tiers.length - 1;
}

// --- Barra de previsió ---
const HOUR = 3600;
/** Hores seguides al principi de la barra; després, de 3 en 3 (el pas de l'ECMWF, que és el que arriba més lluny). */
export const WIND_HOURLY_SPAN_H = 48;

/**
 * Passos de la barra de previsió (segons): des de l'hora en punt més propera a ara, d'hora en hora durant dos dies i
 * de tres en tres (les hores de l'ECMWF) fins a l'última que té el model global.
 */
export function windTimelineSteps(nowSec: number, lastValidSec: number): number[] {
  const start = Math.round(nowSec / HOUR) * HOUR;
  if (!(lastValidSec > start)) return [start];
  const steps: number[] = [];
  const hourlyEnd = Math.min(lastValidSec, start + WIND_HOURLY_SPAN_H * HOUR);
  for (let t = start; t <= hourlyEnd; t += HOUR) steps.push(t);
  for (let t = (Math.floor(hourlyEnd / (3 * HOUR)) + 1) * 3 * HOUR; t <= lastValidSec; t += 3 * HOUR) steps.push(t);
  return steps;
}

/**
 * Fins on arriba la barra: l'última hora de l'ECMWF de 3 en 3 h, uns 6 dies. Les passades de les 00 i les 12 UTC continuen
 * fins a 15 dies, però de 6 en 6 h: la meitat dels passos de la barra no hi tindrien dades, i la reproducció s'hi aturava.
 */
export function lastThreeHourlySec(validTimes: ReadonlyArray<string>): number | null {
  let last: number | null = null;
  for (const v of validTimes) {
    const t = Date.parse(v) / 1000;
    if (Number.isNaN(t)) continue;
    if (last !== null && t - last > 3 * HOUR) break;
    last = t;
  }
  return last;
}

/** Hora del model (ISO) més propera a `atSec`, si n'és a `maxSec` segons com a molt. */
export function nearestValidWithin(validTimes: ReadonlyArray<string>, atSec: number, maxSec: number): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const v of validTimes) {
    const t = Date.parse(v) / 1000;
    if (Number.isNaN(t)) continue;
    const d = Math.abs(t - atSec);
    if (d < bestDistance) {
      best = v;
      bestDistance = d;
    }
  }
  return best !== null && bestDistance <= maxSec ? best : null;
}

// Fins on es pot allunyar l'hora del model de la demanada: els models horaris, la mateixa hora; el global (l'últim),
// que va de 3 en 3 h, fins a hora i mitja.
const HOURLY_TOLERANCE_S = 30 * 60;
const GLOBAL_TOLERANCE_S = 90 * 60;

/**
 * Model i hora per a un pas de la barra: el triat pel zoom (tiers[from]) si té aquesta hora; si no (l'AROME arriba a
 * dos dies, l'ARPEGE a quatre), el següent més gruixut que cobreixi la vista i la tingui. Null si cap no la té. Un
 * model del qual no es poden saber les hores (falla latest.json) es salta.
 */
export async function resolveTierForTime<M extends { valid_times: ReadonlyArray<string>; variables?: ReadonlyArray<string> }>(
  tiers: ReadonlyArray<WindTier>,
  from: number,
  view: Bounds,
  atSec: number,
  loadMeta: (domain: string) => Promise<M>,
  /** Si es dona, es salten els models que no la tenen (no tots els HD publiquen ratxes). */
  variable?: string
): Promise<{ tier: WindTier; valid: string; meta: M } | null> {
  for (let i = Math.max(0, from); i < tiers.length; i++) {
    const tier = tiers[i];
    if (tier.area && !containsBounds(tier.area, view)) continue;
    let meta: M;
    try {
      meta = await loadMeta(tier.domain);
    } catch {
      continue;
    }
    if (variable && meta.variables && !meta.variables.includes(variable)) continue;
    const valid = nearestValidWithin(meta.valid_times, atSec, i === tiers.length - 1 ? GLOBAL_TOLERANCE_S : HOURLY_TOLERANCE_S);
    if (valid) return { tier, valid, meta };
  }
  return null;
}

/**
 * Components u (cap a l'est) i v (cap al nord) a partir de la velocitat i la direcció d'on ve el vent (graus, 0 =
 * del nord), que és el que torna la biblioteca d'Open-Meteo en llegir el vent.
 */
export function componentsFromSpeedDir(speed: ArrayLike<number>, fromDeg: ArrayLike<number>): { u: Float32Array; v: Float32Array } {
  const n = speed.length;
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const rad = (fromDeg[i] * Math.PI) / 180;
    u[i] = -speed[i] * Math.sin(rad);
    v[i] = -speed[i] * Math.cos(rad);
  }
  return { u, v };
}

/** Longitud dins de [-180, 180): el mapa en dona de més enllà quan es dona la volta al món. */
export const wrapLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Columna (amb decimals) d'una longitud, comptant cap a l'est des de la primera: val per a graelles que creuen els 180°. */
const columnOf = (g: GridGeometry, lon: number): number => ((((lon - g.lon0) % 360) + 360) % 360) / g.dx;

/**
 * Vent (m/s) en un punt, interpolat entre les quatre cel·les del voltant. Escriu u i v a `out` i torna false fora de
 * la graella o si alguna de les quatre no té dada.
 */
export function sampleWind(g: WindGrid, lon: number, lat: number, out: Float32Array | number[]): boolean {
  if (g.nx < 2 || g.ny < 2) return false;
  const fx = columnOf(g, lon);
  const fy = (lat - g.lat0) / g.dy;
  if (!(fx >= 0 && fy >= 0 && fx <= g.nx - 1 && fy <= g.ny - 1)) return false;
  const i = Math.min(Math.floor(fx), g.nx - 2);
  const j = Math.min(Math.floor(fy), g.ny - 2);
  const tx = fx - i;
  const ty = fy - j;
  const k = j * g.nx + i;
  const kn = k + g.nx;
  const u00 = g.u[k], u10 = g.u[k + 1], u01 = g.u[kn], u11 = g.u[kn + 1];
  const v00 = g.v[k], v10 = g.v[k + 1], v01 = g.v[kn], v11 = g.v[kn + 1];
  // NaN: fora del domini del model (o sense dada). Una comparació amb NaN sempre és falsa.
  if (!(u00 === u00 && u10 === u10 && u01 === u01 && u11 === u11 && v00 === v00 && v10 === v10 && v01 === v01 && v11 === v11)) return false;
  const a = 1 - tx;
  const b = 1 - ty;
  out[0] = (u00 * a + u10 * tx) * b + (u01 * a + u11 * tx) * ty;
  out[1] = (v00 * a + v10 * tx) * b + (v01 * a + v11 * tx) * ty;
  return true;
}

/** Velocitat (m/s) en un punt, interpolada entre les quatre cel·les del voltant; NaN fora de la graella o sense dada. */
export function sampleSpeed(g: SpeedGrid, lon: number, lat: number): number {
  if (g.nx < 2 || g.ny < 2) return NaN;
  const fx = columnOf(g, lon);
  const fy = (lat - g.lat0) / g.dy;
  if (!(fx >= 0 && fy >= 0 && fx <= g.nx - 1 && fy <= g.ny - 1)) return NaN;
  const i = Math.min(Math.floor(fx), g.nx - 2);
  const j = Math.min(Math.floor(fy), g.ny - 2);
  const tx = fx - i;
  const ty = fy - j;
  const k = j * g.nx + i;
  const kn = k + g.nx;
  // Amb una cel·la sense dada, el resultat és NaN.
  return (g.speed[k] * (1 - tx) + g.speed[k + 1] * tx) * (1 - ty) + (g.speed[kn] * (1 - tx) + g.speed[kn + 1] * tx) * ty;
}

// --- Colors: velocitat en km/h, amb els canvis a les fronteres de l'escala de Beaufort de l'app (utils/beaufort.ts) ---
// Calma fosca (el mapa fosc s'hi veu a través), blaus i cians per al vent normal com al giny de Detall, verds i grocs
// quan es fa fresc, taronja i vermell als temporals, i fúcsia fins al blanc rosat als huracans.
export const WIND_STOPS: ReadonlyArray<{ kmh: number; color: string }> = [
  { kmh: 0, color: '#1e2540' },
  { kmh: 6, color: '#23306e' },
  { kmh: 11, color: '#1d4fbf' },
  { kmh: 19, color: '#0b84c6' },
  { kmh: 29, color: '#0fb5c9' },
  { kmh: 39, color: '#16b886' },
  { kmh: 50, color: '#8cc63e' },
  { kmh: 61, color: '#f2c12e' },
  { kmh: 74, color: '#f47c20' },
  { kmh: 87, color: '#e8384f' },
  { kmh: 101, color: '#d0307e' },
  { kmh: 117, color: '#a12fb5' },
  { kmh: 150, color: '#f3d4f7' }
];

export const WIND_LUT_MAX_KMH = 200;

// Jet: els mateixos colors, repartits de 100 km/h en amunt (per sota, fosc: allà no hi ha jet i es veu el mapa). Blau i
// cian de 100 a 150 km/h, verd i groc fins a 200, taronja i vermell fins a 250, i fúcsia fins al rosa pàl·lid més
// amunt: els jets més forts de l'hivern passen dels 300 km/h.
export const JET_STOPS: ReadonlyArray<{ kmh: number; color: string }> = [
  { kmh: 0, color: '#1e2540' },
  { kmh: 80, color: '#23306e' },
  { kmh: 100, color: '#1d4fbf' },
  { kmh: 125, color: '#0b84c6' },
  { kmh: 150, color: '#0fb5c9' },
  { kmh: 165, color: '#16b886' },
  { kmh: 185, color: '#8cc63e' },
  { kmh: 200, color: '#f2c12e' },
  { kmh: 225, color: '#f47c20' },
  { kmh: 250, color: '#e8384f' },
  { kmh: 275, color: '#d0307e' },
  { kmh: 300, color: '#a12fb5' },
  { kmh: 350, color: '#f3d4f7' }
];

export const JET_LUT_MAX_KMH = 400;
/** Escala de la llegenda del jet (km/h): de 50, on encara no n'hi ha, a 350. */
export const JET_LEGEND = { min: 50, max: 350, ticks: [50, 100, 150, 200, 250, 300, 350] } as const;

/** Paleta dels colors: la del vent a 10 m (vent i ratxes, la mateixa escala) o la del jet. */
export type WindPalette = 'wind' | 'jet';
const PALETTES: Record<WindPalette, { stops: ReadonlyArray<{ kmh: number; color: string }>; max: number }> = {
  wind: { stops: WIND_STOPS, max: WIND_LUT_MAX_KMH },
  jet: { stops: JET_STOPS, max: JET_LUT_MAX_KMH }
};
export const paletteForMode = (mode: WindColorMode): WindPalette => (mode === 'jet' ? 'jet' : 'wind');

const hexRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
];

/** Color (RGB) d'una velocitat en km/h, fos entre les parades (les del vent, si no se'n donen d'altres). */
export const windRgb = (kmh: number, stops: ReadonlyArray<{ kmh: number; color: string }> = WIND_STOPS): [number, number, number] => {
  if (!(kmh > stops[0].kmh)) return hexRgb(stops[0].color);
  for (let i = 1; i < stops.length; i++) {
    if (kmh <= stops[i].kmh) {
      const lo = stops[i - 1];
      const hi = stops[i];
      const t = (kmh - lo.kmh) / (hi.kmh - lo.kmh);
      const a = hexRgb(lo.color);
      const b = hexRgb(hi.color);
      return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * t)) as [number, number, number];
    }
  }
  return hexRgb(stops[stops.length - 1].color);
};

const luts: Partial<Record<WindPalette, Uint8ClampedArray>> = {};
/** Taula de colors d'una paleta, de 0 al seu màxim (WIND_LUT_MAX_KMH o JET_LUT_MAX_KMH) km/h, d'un en un (RGBA). */
export const windLut = (palette: WindPalette = 'wind'): Uint8ClampedArray => {
  const cached = luts[palette];
  if (cached) return cached;
  const { stops, max } = PALETTES[palette];
  const lut = new Uint8ClampedArray((max + 1) * 4);
  for (let k = 0; k <= max; k++) {
    const [r, g, b] = windRgb(k, stops);
    lut.set([r, g, b, 255], k * 4);
  }
  luts[palette] = lut;
  return lut;
};

/** Gradient CSS de la llegenda, de 0 a `maxKmh`. */
export const windLegendGradient = (maxKmh = 120): string => speedLegendGradient(WIND_STOPS, 0, maxKmh);

/** Gradient CSS de la llegenda del jet, de `minKmh` a `maxKmh`. */
export const jetLegendGradient = (minKmh: number, maxKmh: number): string => speedLegendGradient(JET_STOPS, minKmh, maxKmh);

function speedLegendGradient(stops: ReadonlyArray<{ kmh: number; color: string }>, minKmh: number, maxKmh: number): string {
  const span = maxKmh - minKmh;
  const pct = (kmh: number) => `${(((kmh - minKmh) / span) * 100).toFixed(1)}%`;
  const rgb = (kmh: number) => `rgb(${windRgb(kmh, stops).join(',')})`;
  // Els extrems, amb el color fos que hi toca (minKmh i maxKmh poden caure entre dues parades).
  const inner = stops.filter((st) => st.kmh > minKmh && st.kmh < maxKmh).map((st) => `${st.color} ${pct(st.kmh)}`);
  return `linear-gradient(to right, ${[`${rgb(minKmh)} 0.0%`, ...inner, `${rgb(maxKmh)} 100.0%`].join(', ')})`;
}

// --- Rajoles del camp de colors (Web Mercator, esquema XYZ) ---
const tileLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tileLat = (y: number, z: number) => {
  const n = Math.PI * (1 - (2 * y) / 2 ** z);
  return (Math.atan(Math.sinh(n)) * 180) / Math.PI;
};

/** Límits de la graella (oest, sud, est, nord), dels centres de les cel·les dels extrems. */
export const gridBounds = (g: GridGeometry): Bounds => [g.lon0, g.lat0, g.lon0 + g.dx * (g.nx - 1), g.lat0 + g.dy * (g.ny - 1)];

/**
 * Imatge d'una rajola: cada píxel, el color de la velocitat al seu punt (la del vent o la de la ratxa, amb la mateixa
 * escala: es pot comparar l'una amb l'altra; la del jet, amb la seva). Fora de la graella, transparent. null si la
 * rajola no toca la graella (el mapa no hi dibuixa res).
 */
export function renderWindTile(g: WindGrid | SpeedGrid, z: number, x: number, y: number, size: number, palette: WindPalette = 'wind'): ImageData | null {
  const speedOnly = 'speed' in g ? g : null;
  const wind = 'speed' in g ? null : g;
  const [gw, gs, ge, gn] = gridBounds(g);
  const west = tileLon(x, z);
  const east = tileLon(x + 1, z);
  const north = tileLat(y, z);
  const south = tileLat(y + 1, z);
  // La graella pot passar dels 180°: la rajola també la pot tocar una volta més enllà o més ençà.
  const touches = [-360, 0, 360].some((turn) => east + turn >= gw && west + turn <= ge);
  if (!touches || north < gs || south > gn) return null;
  const table = windLut(palette);
  const maxKmh = PALETTES[palette].max;
  const data = new Uint8ClampedArray(size * size * 4);
  const lons = new Float64Array(size);
  for (let i = 0; i < size; i++) lons[i] = tileLon(x + (i + 0.5) / size, z);
  const out = new Float32Array(2);
  let any = false;
  for (let j = 0; j < size; j++) {
    const lat = tileLat(y + (j + 0.5) / size, z);
    if (lat < gs || lat > gn) continue;
    const row = j * size * 4;
    for (let i = 0; i < size; i++) {
      let ms: number;
      if (speedOnly) {
        ms = sampleSpeed(speedOnly, lons[i], lat);
        if (!(ms === ms)) continue;
      } else {
        if (!wind || !sampleWind(wind, lons[i], lat, out)) continue;
        ms = Math.hypot(out[0], out[1]);
      }
      const kmh = Math.max(0, ms) * 3.6;
      const k = Math.min(maxKmh, Math.round(kmh)) * 4;
      const p = row + i * 4;
      data[p] = table[k];
      data[p + 1] = table[k + 1];
      data[p + 2] = table[k + 2];
      data[p + 3] = 255;
      any = true;
    }
  }
  return any ? new ImageData(data, size, size) : null;
}

// --- Partícules ---
/** Quantes partícules per a una vista (px CSS): més com més gran, amb sostre per als ordinadors grans. */
export const particleCountFor = (width: number, height: number): number =>
  Math.round(Math.max(400, Math.min(4500, (width * height) / 260)));

/**
 * Velocitat a la pantalla (px CSS per segon) d'una partícula amb vent de `ms` m/s. No depèn del zoom (com a les
 * animacions de vent habituals) i creix menys que el vent: la calma encara es mou i un temporal no és un llamp.
 */
export const particleScreenSpeed = (ms: number): number => 9 * Math.pow(Math.max(0, ms), 0.75);

/**
 * Distància (px CSS) entre els punts del camp de pantalla de les partícules: 8 px, i més en pantalles grans, perquè
 * no en passin de ~7.000. Calcular-lo costava 90 ms en una pantalla d'ordinador amb punts cada 8 px; el vent no canvia
 * prou d'un punt a l'altre perquè es noti.
 */
export const fieldCellFor = (width: number, height: number): number =>
  Math.max(8, Math.ceil(Math.sqrt((Math.max(0, width) * Math.max(0, height)) / 7000)));
