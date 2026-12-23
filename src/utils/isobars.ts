// src/utils/isobars.ts
// Isobares del mapa del radar: la pressió a nivell del mar de l'ECMWF (0,25°), dibuixada com a línies. Aquí hi ha la
// part pura: suavitzat del camp, traçat de les línies, quines es veuen a cada zoom, quina zona es llegeix i com es
// pinten. El càlcul va en un worker (workers/isobars.worker.ts) i la capa és a hooks/radar/useIsobars.ts.
//
// Per què així (prova del 2026-12-18):
// - Un sol model global. Als models d'1–2 km la pressió reduïda a nivell del mar fa baixes i altes falses damunt de
//   les muntanyes, i dos models no casen a la vora del domini (amb línies, es veu molt). L'AROME HD ni la publica.
// - Fins i tot l'ECMWF fa ziga-zagues damunt dels Alps: el camp es suavitza (gaussià d'uns 50 km) abans de traçar.
//   Sense suavitzar, a més, els números no hi caben (la línia gira massa).
// - Les línies es tracen una vegada per hora i zona, en coordenades geogràfiques: no hi ha juntures entre rajoles i
//   moure el mapa o fer zoom no recalcula res. Quines es veuen a cada zoom ho decideix l'estil del mapa.
import type { BaseLayerType, Overlays } from './radarPhysics';

export const ISOBAR_DOMAIN = 'ecmwf_ifs025';
/** L'ECMWF passa cada 6 h i en dona una hora de cada tres. */
export const ISOBAR_CYCLE = { runSec: 6 * 3600, stepSec: 3 * 3600 } as const;
export const ISOBAR_MODEL_LABEL = 'ECMWF';
/**
 * Nivell que es dibuixa. En superfície, la pressió a nivell del mar (hPa). En alçada, les isohipses de 500 hPa: l'alçada
 * on la pressió és de 500 hPa (uns 5.500 m), en decàmetres (552 = 5.520 m), com als mapes d'altura. Les DANA hi
 * surten com a baixes tancades. Tot el que segueix (intervals, gruixudes, centres) val en hPa o en dam.
 */
export type IsobarLevel = 'surface' | 'upper';
export const ISOBAR_LEVELS: Record<IsobarLevel, { variable: string; scale: number; unit: 'hPa' | 'dam' }> = {
  surface: { variable: 'pressure_msl', scale: 1, unit: 'hPa' },
  // El fitxer la dona en metres.
  upper: { variable: 'geopotential_height_500hPa', scale: 0.1, unit: 'dam' }
};

// --- Interval segons el zoom ---
// 4 hPa de lluny (el dels mapes sinòptics), 2 hPa a partir del zoom 6 i 1 hPa a partir del 7: amb 2 hPa, Catalunya
// al zoom d'obertura del radar (7) tenia una o dues línies els dies de poc gradient.
export type IsobarStep = 1 | 2 | 4;
export const ISOBAR_STEP2_ZOOM = 6;
export const ISOBAR_STEP1_ZOOM = 7;

export const isobarStepForZoom = (zoom: number): IsobarStep =>
  zoom >= ISOBAR_STEP1_ZOOM ? 1 : zoom >= ISOBAR_STEP2_ZOOM ? 2 : 4;

/** L'interval més gruixut en què surt una isobara: 1016 → 4, 1014 → 2, 1013 → 1. */
export const isobarClass = (value: number): IsobarStep => (value % 4 === 0 ? 4 : value % 2 === 0 ? 2 : 1);

/** Una línia més gruixuda cada 20 hPa (1000, 1020, 1040) per llegir el mapa d'un cop d'ull. */
export const isMajorIsobar = (value: number): boolean => value % 20 === 0;

// --- Suavitzat ---
export const SMOOTH_KM = 50;
const KM_PER_DEG = 111.2;
// Prop dels pols una cel·la fa pocs km d'ample: el nucli no creix sense límit.
const MAX_SIGMA_CELLS = 12;

const gaussianKernel = (sigma: number): Float64Array => {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  return k;
};

/**
 * Suavitzat gaussià separable d'una graella regular (files = latitud, de sud a nord; columnes = longitud). La sigma és
 * la mateixa en km a totes dues direccions: en columnes creix amb la latitud. Les vores repeteixen l'últim valor i
 * els forats (NaN) no compten.
 */
export function smoothGrid(
  values: Float32Array, nx: number, ny: number, lat0: number, dx: number, dy: number, km: number = SMOOTH_KM
): Float32Array {
  if (km <= 0) return Float32Array.from(values);
  const tmp = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  const kernels = new globalThis.Map<number, Float64Array>();
  const kernelFor = (sigma: number) => {
    const key = Math.round(sigma * 10) / 10;
    let k = kernels.get(key);
    if (!k) { k = gaussianKernel(key); kernels.set(key, k); }
    return k;
  };

  // Files (longitud): sigma segons la latitud de la fila.
  for (let y = 0; y < ny; y++) {
    const lat = lat0 + y * dy;
    const sigma = Math.min(MAX_SIGMA_CELLS, km / (KM_PER_DEG * dx * Math.max(0.05, Math.cos((lat * Math.PI) / 180))));
    const k = kernelFor(sigma);
    const r = (k.length - 1) / 2;
    const row = y * nx;
    for (let x = 0; x < nx; x++) {
      let sum = 0;
      let wsum = 0;
      for (let i = -r; i <= r; i++) {
        const xx = x + i < 0 ? 0 : x + i >= nx ? nx - 1 : x + i;
        const v = values[row + xx];
        if (v === v) { const w = k[i + r]; sum += v * w; wsum += w; }
      }
      tmp[row + x] = wsum > 0 ? sum / wsum : NaN;
    }
  }
  // Columnes (latitud).
  const k = kernelFor(Math.min(MAX_SIGMA_CELLS, km / (KM_PER_DEG * dy)));
  const r = (k.length - 1) / 2;
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      let sum = 0;
      let wsum = 0;
      for (let i = -r; i <= r; i++) {
        const yy = y + i < 0 ? 0 : y + i >= ny ? ny - 1 : y + i;
        const v = tmp[yy * nx + x];
        if (v === v) { const w = k[i + r]; sum += v * w; wsum += w; }
      }
      // Un forat continua sent un forat: el suavitzat no s'inventa dades on no n'hi ha.
      out[y * nx + x] = values[y * nx + x] === values[y * nx + x] && wsum > 0 ? sum / wsum : NaN;
    }
  }
  return out;
}

// --- Traçat (marching squares) ---
export interface ContourLine {
  value: number;
  closed: boolean;
  /** Punts en coordenades de la graella, aplanats: [x0, y0, x1, y1, ...]. */
  points: number[];
}

/**
 * Línies d'igual valor cada `step` sobre una graella (files de sud a nord). Cada cel·la (a baix a l'esquerra a, a baix
 * a la dreta b, a dalt a la dreta c, a dalt a l'esquerra d) aporta segments entre els punts on el valor creua les seves
 * vores; després els segments que comparteixen vora s'encadenen en línies. Les selles es resolen amb la mitjana dels
 * quatre vèrtexs.
 */
export function contourGrid(values: Float32Array, nx: number, ny: number, step: number): ContourLine[] {
  // Segments per nivell: parells d'identificadors de vora. Vora horitzontal (x,y)-(x+1,y): 2·(y·nx+x);
  // vertical (x,y)-(x,y+1): 2·(y·nx+x)+1.
  const segsByLevel = new globalThis.Map<number, number[]>();
  const hEdge = (x: number, y: number) => 2 * (y * nx + x);
  const vEdge = (x: number, y: number) => 2 * (y * nx + x) + 1;

  for (let y = 0; y < ny - 1; y++) {
    for (let x = 0; x < nx - 1; x++) {
      const a = values[y * nx + x];
      const b = values[y * nx + x + 1];
      const c = values[(y + 1) * nx + x + 1];
      const d = values[(y + 1) * nx + x];
      if (a !== a || b !== b || c !== c || d !== d) continue;
      const lo = Math.min(a, b, c, d);
      const hi = Math.max(a, b, c, d);
      const first = Math.ceil(lo / step) * step;
      if (first > hi) continue;
      const e0 = hEdge(x, y);
      const e1 = vEdge(x + 1, y);
      const e2 = hEdge(x, y + 1);
      const e3 = vEdge(x, y);
      for (let level = first; level <= hi; level += step) {
        const idx = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
        if (idx === 0 || idx === 15) continue;
        let segs = segsByLevel.get(level);
        if (!segs) { segs = []; segsByLevel.set(level, segs); }
        switch (idx) {
          case 1: case 14: segs.push(e3, e0); break;
          case 2: case 13: segs.push(e0, e1); break;
          case 3: case 12: segs.push(e3, e1); break;
          case 4: case 11: segs.push(e1, e2); break;
          case 6: case 9: segs.push(e0, e2); break;
          case 7: case 8: segs.push(e3, e2); break;
          case 5: {
            // a i c amunt: si el centre també hi és, a i c queden units i els segments envolten b i d.
            if ((a + b + c + d) / 4 >= level) segs.push(e0, e1, e2, e3);
            else segs.push(e3, e0, e1, e2);
            break;
          }
          case 10: {
            // b i d amunt: si el centre també hi és, b i d queden units i els segments envolten a i c.
            if ((a + b + c + d) / 4 >= level) segs.push(e3, e0, e1, e2);
            else segs.push(e0, e1, e2, e3);
            break;
          }
        }
      }
    }
  }

  // Punt on el nivell creua una vora (interpolació lineal entre els dos vèrtexs).
  const pointOf = (edge: number, level: number, out: number[]) => {
    const cell = edge >> 1;
    const x = cell % nx;
    const y = (cell - x) / nx;
    const v0 = values[cell];
    const v1 = edge & 1 ? values[cell + nx] : values[cell + 1];
    const t = v1 === v0 ? 0.5 : (level - v0) / (v1 - v0);
    if (edge & 1) out.push(x, y + t);
    else out.push(x + t, y);
  };

  const lines: ContourLine[] = [];
  for (const [level, segs] of segsByLevel) {
    const n = segs.length / 2;
    // Cada vora la comparteixen com a molt dos segments del mateix nivell.
    const firstAt = new globalThis.Map<number, number>();
    const secondAt = new globalThis.Map<number, number>();
    for (let s = 0; s < n; s++) {
      for (const e of [segs[2 * s], segs[2 * s + 1]]) {
        if (firstAt.has(e)) secondAt.set(e, s);
        else firstAt.set(e, s);
      }
    }
    const used = new Uint8Array(n);
    const otherSegAt = (edge: number, seg: number) => {
      const f = firstAt.get(edge);
      if (f !== undefined && f !== seg) return f;
      const s2 = secondAt.get(edge);
      return s2 !== undefined && s2 !== seg ? s2 : -1;
    };
    const otherEdge = (seg: number, edge: number) => (segs[2 * seg] === edge ? segs[2 * seg + 1] : segs[2 * seg]);
    // Recorre la cadena des d'un extrem del segment cap enfora: vores en ordre.
    const walk = (seg: number, edge: number): number[] => {
      const edges: number[] = [];
      let cur = seg;
      let e = edge;
      for (;;) {
        const next = otherSegAt(e, cur);
        if (next < 0 || used[next]) break;
        used[next] = 1;
        e = otherEdge(next, e);
        edges.push(e);
        cur = next;
      }
      return edges;
    };
    for (let s = 0; s < n; s++) {
      if (used[s]) continue;
      used[s] = 1;
      const a = segs[2 * s];
      const b = segs[2 * s + 1];
      const forward = walk(s, b);
      const closed = forward.length > 0 && forward[forward.length - 1] === a;
      const backward = closed ? [] : walk(s, a);
      const edges = [...backward.reverse(), a, b, ...(closed ? forward.slice(0, -1) : forward)];
      const points: number[] = [];
      for (const e of edges) pointOf(e, level, points);
      if (closed) points.push(points[0], points[1]);
      lines.push({ value: level, closed, points });
    }
  }
  return lines;
}

// --- Arrodoniment de les línies (Chaikin) ---
// Les línies de la graella de 0,25° són trams rectes d'uns 28 km: de prop es veurien les cantonades. Cada passada
// talla les cantonades i dobla els punts; els extrems d'una línia oberta es queden on són.
export function chaikin(points: number[], closed: boolean, iterations: number): number[] {
  let pts = points;
  for (let it = 0; it < iterations; it++) {
    const n = pts.length / 2;
    if (n < 3) return pts;
    const out: number[] = [];
    if (closed) {
      // L'últim punt repeteix el primer: es treballa sobre els n-1 diferents i es torna a tancar.
      const m = n - 1;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const x0 = pts[2 * i], y0 = pts[2 * i + 1], x1 = pts[2 * j], y1 = pts[2 * j + 1];
        out.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1, 0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
      }
      out.push(out[0], out[1]);
    } else {
      out.push(pts[0], pts[1]);
      for (let i = 0; i < n - 1; i++) {
        const x0 = pts[2 * i], y0 = pts[2 * i + 1], x1 = pts[2 * i + 2], y1 = pts[2 * i + 3];
        out.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1, 0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
      }
      out.push(pts[2 * n - 2], pts[2 * n - 1]);
    }
    pts = out;
  }
  return pts;
}

/**
 * Passades de Chaikin segons el zoom: trams finals de ~6 px fins a un zoom més enllà del de la lectura (de més a prop
 * ja es torna a llegir i a traçar). Al zoom 7, quatre passades; de lluny (zoom 3), cap.
 */
export const chaikinIterationsForZoom = (zoom: number, cellDeg: number = 0.25): number => {
  const cellPx = (cellDeg * 512 * 2 ** (zoom + 1)) / 360;
  return Math.max(0, Math.min(4, Math.ceil(Math.log2(cellPx / 6))));
};

// --- De la graella a GeoJSON ---
export interface IsobarGrid {
  values: Float32Array;
  nx: number;
  ny: number;
  /** Longitud i latitud del primer punt (columna 0, fila 0, la més al sud). */
  lon0: number;
  lat0: number;
  dx: number;
  dy: number;
}

export interface IsobarLineFeature {
  type: 'Feature';
  properties: { value: number; k: IsobarStep; major: boolean };
  geometry: { type: 'LineString'; coordinates: [number, number][] };
}
/**
 * Centre d'alta (H) o de baixa (L): valor del camp sense suavitzar, fondària (hPa) a la seva escala i zoom des del
 * qual domina prou tros de pantalla per tenir lletra.
 */
export interface IsobarCentreFeature {
  type: 'Feature';
  properties: { kind: 'H' | 'L'; value: number; depth: number; minzoom: number };
  geometry: { type: 'Point'; coordinates: [number, number] };
}
export type IsobarFeature = IsobarLineFeature | IsobarCentreFeature;
export interface IsobarCollection {
  type: 'FeatureCollection';
  features: IsobarFeature[];
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

// --- Centres d'altes i baixes ---
// Com als mapes sinòptics: una A o una B al centre de cada sistema, amb la pressió central. On és el centre es busca
// al camp suavitzat (el brut fa mínims i màxims falsos damunt de les muntanyes); el valor, al camp brut del voltant,
// perquè el suavitzat aplana les baixes petites uns quants hPa.
//
// Quins surten a cada zoom es decideix com la prominència de les muntanyes, un sol cop per a totes les escales:
// - aïllament: fins on el centre és el punt més baix (o més alt) del voltant, en km;
// - fondària: quant puja (o baixa) la pressió, com a mínim, en tota la volta d'un cercle dins d'aquest aïllament.
// Una lletra surt quan l'aïllament omple CENTRE_SCREEN_RADIUS_PX de pantalla: de lluny, només les borrasques i els
// anticiclons grans; de prop, també les baixes tèrmiques. Una borrasca gran no desapareix en acostar-s'hi.
//
// Damunt de les muntanyes, la pressió a nivell del mar és una extrapolació per sota de la roca i fa altes i baixes
// falses. Allà el camp brut és rugós: la diferència amb el suavitzat (de 100 a 250 km del centre, perquè una baixa
// petita i intensa sobre el mar no compti com a soroll) diu quant soroll hi ha. Un centre n'ha de ser almenys el triple
// de fons, o el doble si és un sistema gran (6 hPa o més, com l'anticicló siberià). Calibrat amb el camp mundial de
// l'ECMWF del 18-12-2026: cauen les altes i baixes falses dels Andes, el Tibet, Sumatra, Sulawesi i Groenlàndia.
// La pressió central es pren del camp brut amb un suavitzat mínim (3×3), que conserva les baixes petites i no agafa
// el soroll d'una sola cel·la; sobre terreny rugós, del suavitzat.
export interface PressureCentre {
  kind: 'H' | 'L';
  lon: number;
  lat: number;
  value: number;
  depth: number;
  /** Aïllament fiable (km): dins la graella i sense cap punt més extrem. */
  isolationKm: number;
  /** Soroll del camp brut al voltant (hPa): alt damunt de les muntanyes. */
  noise: number;
}

export const CENTRE_SCREEN_RADIUS_PX = 140;
/** Cap centre domina menys d'això (escala d'una baixa tèrmica)... */
export const CENTRE_MIN_KM = 150;
/** ...i a partir d'aquí ja domina a tots els zooms (escala d'una borrasca atlàntica). */
export const CENTRE_MAX_KM = 1200;
// Radis on es mesura la fondària, de ~1,35 en ~1,35.
const CENTRE_RADII_KM = [150, 200, 270, 360, 480, 650, 870, 1200];
const RING_POINTS = 36;
// Prou anell dins la zona llegida per saber si el sistema és tancat.
const MIN_RING_INSIDE = 0.7;
const RAW_SEARCH_KM = 100;
const NOISE_INNER_KM = 100;
const NOISE_OUTER_KM = 250;
const NOISE_DEPTH_FACTOR = 3;
const BIG_SYSTEM_HPA = 6;
const BIG_SYSTEM_NOISE_FACTOR = 2;
/** Soroll (hPa) a partir del qual el valor brut ja no és de fiar. */
const ROUGH_HPA = 0.7;
/** Fondària mínima perquè valgui la pena: les de menys no surten a cap zoom. */
export const MIN_CENTRE_DEPTH = 0.5;

const kmPerPxAtZoom0 = (lat: number) => (40075 * Math.cos((lat * Math.PI) / 180)) / 512;

/** Zoom des del qual un centre amb aquest aïllament omple CENTRE_SCREEN_RADIUS_PX de pantalla. */
export const centreMinZoom = (isolationKm: number, lat: number): number => {
  if (isolationKm >= CENTRE_MAX_KM) return 0;
  return Math.max(0, Math.log2((CENTRE_SCREEN_RADIUS_PX * kmPerPxAtZoom0(lat)) / isolationKm));
};

const bilinear = (v: Float32Array, nx: number, x: number, y: number): number => {
  const x0 = Math.min(Math.floor(x), nx - 2);
  const y0 = Math.min(Math.floor(y), Math.max(0, Math.floor(v.length / nx) - 2));
  const tx = x - x0;
  const ty = y - y0;
  const i = y0 * nx + x0;
  return v[i] * (1 - tx) * (1 - ty) + v[i + 1] * tx * (1 - ty) + v[i + nx + 1] * tx * ty + v[i + nx] * (1 - tx) * ty;
};

/** Mitjana 3×3 amb pesos 1-2-1 (NaN si hi falta algun punt). */
const binomial3 = (v: Float32Array, nx: number, x: number, y: number): number => {
  const i = y * nx + x;
  return (
    v[i - nx - 1] + 2 * v[i - nx] + v[i - nx + 1] +
    2 * v[i - 1] + 4 * v[i] + 2 * v[i + 1] +
    v[i + nx - 1] + 2 * v[i + nx] + v[i + nx + 1]
  ) / 16;
};

export interface CentreOptions {
  /** Només els mínims (L) o només els màxims (H); per defecte, tots dos. */
  only?: 'L' | 'H';
  /** Fondària mínima, a les unitats del camp (per defecte MIN_CENTRE_DEPTH hPa). */
  minDepth?: number;
}

/**
 * Centres d'altes i baixes d'una graella: mínims (o màxims) del camp suavitzat aïllats almenys CENTRE_MIN_KM i amb
 * almenys MIN_CENTRE_DEPTH hPa de fondària. Només els de dins de `inner` (la zona que es mira, no el marge de
 * lectura), si n'hi ha. Serveix també per a altres camps, com els nuclis freds de la temperatura a 500 hPa
 * (utils/coldCores.ts): `options` hi tria només els mínims i la fondària, en graus.
 */
export function findCentres(
  raw: Float32Array,
  smooth: Float32Array,
  grid: Omit<IsobarGrid, 'values'>,
  inner?: Bounds,
  { only, minDepth = MIN_CENTRE_DEPTH }: CentreOptions = {}
): PressureCentre[] {
  const { nx, ny, lon0, lat0, dx, dy } = grid;
  const out: PressureCentre[] = [];
  const kmRow = KM_PER_DEG * dy;
  const kmColOf = (yy: number) => KM_PER_DEG * dx * Math.cos(((lat0 + yy * dy) * Math.PI) / 180);
  for (let y = 1; y < ny - 1; y++) {
    const lat = lat0 + y * dy;
    if (Math.abs(lat) > 80) continue;
    if (inner && (lat < inner[1] || lat > inner[3])) continue;
    const kmCol = kmColOf(y);
    for (let x = 1; x < nx - 1; x++) {
      const lon = lon0 + x * dx;
      if (inner && (lon < inner[0] || lon > inner[2])) continue;
      const idx = y * nx + x;
      const c = smooth[idx];
      if (c !== c) continue;
      // Primer, els 8 veïns (descarta gairebé tots els punts).
      let isMin = true;
      let isMax = true;
      for (let j = -1; j <= 1 && (isMin || isMax); j++) {
        for (let i = -1; i <= 1; i++) {
          if (i === 0 && j === 0) continue;
          const v = smooth[idx + j * nx + i];
          if (v !== v) { isMin = false; isMax = false; break; }
          if (v <= c) isMin = false;
          if (v >= c) isMax = false;
        }
      }
      if (only === 'L') isMax = false;
      else if (only === 'H') isMin = false;
      if (!isMin && !isMax) continue;
      // Amb el signe, una alta es tracta com una baixa: «més extrem» és sempre «més petit». Empat: guanya el primer punt.
      const sign = isMin ? 1 : -1;
      const sc = sign * c;

      // 0. Filtre barat: cap punt més extrem a menys de CENTRE_MIN_KM (descarta les ondulacions).
      const ry0 = Math.ceil(CENTRE_MIN_KM / kmRow);
      let near = false;
      for (let yy = Math.max(0, y - ry0); yy <= Math.min(ny - 1, y + ry0) && !near; yy++) {
        const dyKm = (yy - y) * kmRow;
        const kx = kmColOf(yy);
        const rx0 = Math.ceil(CENTRE_MIN_KM / kx);
        for (let xx = Math.max(0, x - rx0); xx <= Math.min(nx - 1, x + rx0); xx++) {
          const dxKm = (xx - x) * kx;
          if (dxKm * dxKm + dyKm * dyKm >= CENTRE_MIN_KM * CENTRE_MIN_KM) continue;
          const j = yy * nx + xx;
          if (j === idx) continue;
          const v = sign * smooth[j];
          if (v < sc || (v === sc && j < idx)) { near = true; break; }
        }
      }
      if (near) continue;

      // 1. Aïllament: el punt més extrem més proper, de fila en fila cap enfora, fins a CENTRE_MAX_KM.
      let iso = CENTRE_MAX_KM;
      for (let d = 0; d < ny; d++) {
        const dyKm = d * kmRow;
        if (dyKm >= iso) break;
        for (let side = d === 0 ? 1 : 0; side < 2; side++) {
          const yy = side === 0 ? y - d : y + d;
          if (yy < 0 || yy >= ny) continue;
          const kx = kmColOf(yy);
          const row = yy * nx;
          for (let e = 0; e < nx; e++) {
            const dxKm = e * kx;
            const dist2 = dxKm * dxKm + dyKm * dyKm;
            if (dist2 >= iso * iso) break;
            const a = x - e;
            const b = x + e;
            let hit = false;
            if (a >= 0) {
              const j = row + a;
              const v = sign * smooth[j];
              if (j !== idx && (v < sc || (v === sc && j < idx))) hit = true;
            }
            if (!hit && e > 0 && b < nx) {
              const j = row + b;
              const v = sign * smooth[j];
              if (v < sc || (v === sc && j < idx)) hit = true;
            }
            if (hit) { iso = Math.sqrt(dist2); break; }
          }
        }
      }
      if (iso < CENTRE_MIN_KM) continue;

      // 2. Fondària: la més gran dels cercles dins de l'aïllament que caben a la graella. El darrer cercle que hi cap
      // és l'aïllament que es pot afirmar.
      let depth = -Infinity;
      let reach = 0;
      for (const r of [...CENTRE_RADII_KM.filter((k) => k < iso), iso]) {
        const rx = r / kmCol;
        const ry = r / kmRow;
        let inside = 0;
        let ringMin = Infinity;
        let ringMax = -Infinity;
        for (let k = 0; k < RING_POINTS; k++) {
          const a = (2 * Math.PI * k) / RING_POINTS;
          const px = x + rx * Math.cos(a);
          const py = y + ry * Math.sin(a);
          if (px < 0 || py < 0 || px > nx - 1 || py > ny - 1) continue;
          const v = bilinear(smooth, nx, px, py);
          if (v !== v) continue;
          inside++;
          if (v < ringMin) ringMin = v;
          if (v > ringMax) ringMax = v;
        }
        if (inside < RING_POINTS * MIN_RING_INSIDE) break;
        reach = r;
        depth = Math.max(depth, isMin ? ringMin - c : c - ringMax);
      }
      if (reach < CENTRE_MIN_KM || depth < minDepth) continue;

      // 3. Soroll del terreny, a la corona de 100 a 250 km.
      let ss = 0;
      let n = 0;
      const ny2 = Math.ceil(NOISE_OUTER_KM / kmRow);
      for (let yy = Math.max(0, y - ny2); yy <= Math.min(ny - 1, y + ny2); yy++) {
        const dyKm = (yy - y) * kmRow;
        const kx = kmColOf(yy);
        const nx2 = Math.ceil(NOISE_OUTER_KM / kx);
        for (let xx = Math.max(0, x - nx2); xx <= Math.min(nx - 1, x + nx2); xx++) {
          const dxKm = (xx - x) * kx;
          const d2 = dxKm * dxKm + dyKm * dyKm;
          if (d2 < NOISE_INNER_KM * NOISE_INNER_KM || d2 > NOISE_OUTER_KM * NOISE_OUTER_KM) continue;
          const r = raw[yy * nx + xx] - smooth[yy * nx + xx];
          if (r !== r) continue;
          ss += r * r;
          n++;
        }
      }
      const noise = n ? Math.sqrt(ss / n) : 0;
      const big = depth >= BIG_SYSTEM_HPA && depth >= BIG_SYSTEM_NOISE_FACTOR * noise;
      if (!big && depth < NOISE_DEPTH_FACTOR * noise) continue;

      // 4. Pressió central: la del camp brut (3×3) del voltant; sobre terreny rugós, la del suavitzat.
      let best = NaN;
      if (noise < ROUGH_HPA) {
        const sy = Math.max(1, Math.round(RAW_SEARCH_KM / kmRow));
        const sx = Math.max(1, Math.round(RAW_SEARCH_KM / kmCol));
        for (let yy = Math.max(1, y - sy); yy <= Math.min(ny - 2, y + sy); yy++) {
          for (let xx = Math.max(1, x - sx); xx <= Math.min(nx - 2, x + sx); xx++) {
            const v = binomial3(raw, nx, xx, yy);
            if (v !== v) continue;
            if (best !== best || (isMin ? v < best : v > best)) best = v;
          }
        }
      }
      out.push({
        kind: isMin ? 'L' : 'H',
        lon,
        lat,
        value: Math.round(best === best ? best : c),
        depth: Math.round(depth * 10) / 10,
        isolationKm: Math.round(reach),
        noise: Math.round(noise * 100) / 100
      });
    }
  }
  return out;
}

/**
 * Fins on arriben les línies (graus, nord o sud). El mapa s'acaba als 85,05°, i al globus Mapbox omple el casquet del pol estirant
 * l'última fila de píxels: cada línia que hi arribava hi feia un raig gruixut, i entre totes, una estrella blanca. S'aturen una mica
 * abans, amb prou marge per al gruix i el vorell amb el mapa allunyat del tot.
 */
export const LINE_MAX_LAT = 84.5;

/** Les files d'una graella on es tracen línies: el suavitzat ja ha fet servir les de més enllà. */
export function lineRows(grid: IsobarGrid, smooth: Float32Array): IsobarGrid {
  const { nx, ny, lat0, dy } = grid;
  const first = Math.max(0, Math.ceil((-LINE_MAX_LAT - lat0) / dy - 1e-6));
  const end = Math.max(first, Math.min(ny, Math.floor((LINE_MAX_LAT - lat0) / dy + 1e-6) + 1));
  return { ...grid, values: smooth.subarray(first * nx, end * nx), ny: end - first, lat0: lat0 + first * dy };
}

export interface BuildOptions {
  step: IsobarStep;
  iterations: number;
  smoothKm?: number;
  /** Busca-hi també els centres d'altes i baixes. */
  centres?: boolean;
  /** Zona on poden ser els centres. */
  inner?: Bounds;
}

/** Suavitza, traça cada `step` hPa i arrodoneix; i hi afegeix els centres d'altes i baixes. En longitud i latitud. */
export function buildIsobars(grid: IsobarGrid, { step, iterations, smoothKm = SMOOTH_KM, centres = false, inner }: BuildOptions): IsobarCollection {
  const smooth = smoothGrid(grid.values, grid.nx, grid.ny, grid.lat0, grid.dx, grid.dy, smoothKm);
  const rows = lineRows(grid, smooth);
  const features: IsobarFeature[] = [];
  for (const line of contourGrid(rows.values, rows.nx, rows.ny, step)) {
    if (line.points.length < 4) continue;
    const pts = chaikin(line.points, line.closed, iterations);
    const coordinates: [number, number][] = [];
    for (let i = 0; i < pts.length; i += 2) {
      coordinates.push([round4(rows.lon0 + pts[i] * rows.dx), round4(rows.lat0 + pts[i + 1] * rows.dy)]);
    }
    const value = Math.round(line.value);
    features.push({ type: 'Feature', properties: { value, k: isobarClass(value), major: isMajorIsobar(value) }, geometry: { type: 'LineString', coordinates } });
  }
  if (centres) {
    for (const c of findCentres(grid.values, smooth, grid, inner)) {
      const minzoom = Math.round(centreMinZoom(c.isolationKm, c.lat) * 100) / 100;
      features.push({ type: 'Feature', properties: { kind: c.kind, value: c.value, depth: c.depth, minzoom }, geometry: { type: 'Point', coordinates: [round4(c.lon), round4(c.lat)] } });
    }
  }
  return { type: 'FeatureCollection', features };
}

// --- Zona que es llegeix ---
export type Bounds = [west: number, south: number, east: number, north: number];

// La zona coberta és la vista amb un 30 % de marge a cada costat: moure's una mica no obliga a tornar a llegir.
const COVER_MARGIN = 0.3;
// I es llegeixen 2° més (8 cel·les), perquè el suavitzat no noti la vora de la zona.
const SMOOTH_PAD_DEG = 2;
// Després d'acostar-s'hi dos zooms (zona 16 vegades més petita), es torna a llegir i a traçar més fi.
const SHRINK_FACTOR = 16;

/**
 * Zona coberta per a una vista: amb marge. A la línia de canvi de data no es talla: continua comptant més enllà de
 * ±180, com els límits que dona el mapa (Fiji, de 175 a 185), i la lectura cus les dues bandes (readRegularZone). Si
 * amb els marges ja fa gairebé la volta, el món sencer.
 */
export const coverBoundsFor = ([w, s, e, n]: Bounds): Bounds => {
  const mx = (e - w) * COVER_MARGIN;
  const my = (n - s) * COVER_MARGIN;
  const south = Math.max(-85, s - my);
  const north = Math.min(85, n + my);
  if (e - w + 2 * (mx + SMOOTH_PAD_DEG) >= 360) return [-180, south, 180, north];
  return [w - mx, south, e + mx, north];
};

/** Zona que es llegeix: la coberta més el marge del suavitzat (amb el món sencer, als costats no n'hi cap). */
export const readBoundsFor = ([w, s, e, n]: Bounds): Bounds => {
  const pad = e - w >= 360 ? 0 : SMOOTH_PAD_DEG;
  return [w - pad, Math.max(-90, s - SMOOTH_PAD_DEG), e + pad, Math.min(90, n + SMOOTH_PAD_DEG)];
};

const areaOf = ([w, s, e, n]: Bounds) => Math.min(360, Math.max(0, e - w)) * Math.max(0, n - s);

/** La vista cap dins la zona d'oest a est? També si el mapa ha passat els 180° i ara compta des de l'altre costat. */
const lonInside = (cover: Bounds, view: Bounds): boolean =>
  cover[2] - cover[0] >= 360 || [-360, 0, 360].some((turn) => view[0] + turn >= cover[0] && view[2] + turn <= cover[2]);

/** Cal llegir una zona nova? Si la vista en surt, o si ens hi hem acostat tant que la zona és massa gran. */
export const needsNewCover = (cover: Bounds | null, view: Bounds): boolean => {
  if (!cover) return true;
  const inside = lonInside(cover, view) && view[1] >= cover[1] && view[3] <= cover[3];
  return !inside || areaOf(view) * SHRINK_FACTOR < areaOf(cover);
};

// --- Colors segons el fons ---
// Línia blanca amb un vorell fosc sobre el fosc, el satèl·lit i les Masses d'aire (imatge opaca); fosca amb vorell
// blanc sobre el clar i el relleu, on el blanc es perdia.
export type IsobarTheme = 'light' | 'dark';

export const isobarThemeFor = (base: BaseLayerType, overlays: Pick<Overlays, 'airmass'>): IsobarTheme =>
  overlays.airmass ? 'light' : base === 'light' || base === 'relief' ? 'dark' : 'light';

// Altes en blau i baixes en vermell, com als mapes del temps de la tele (més clars sobre el fons fosc).
export const ISOBAR_COLORS: Record<IsobarTheme, { line: string; halo: string; text: string; textHalo: string; high: string; low: string }> = {
  light: { line: 'rgba(255,255,255,0.92)', halo: 'rgba(15,23,42,0.55)', text: '#ffffff', textHalo: 'rgba(15,23,42,0.9)', high: '#7dd3fc', low: '#fb7185' },
  dark: { line: 'rgba(30,41,59,0.88)', halo: 'rgba(255,255,255,0.65)', text: '#1e293b', textHalo: 'rgba(255,255,255,0.92)', high: '#1d4ed8', low: '#be123c' }
};

// --- Estil: quines línies es veuen a cada zoom (sense tornar a traçar) ---
const K = ['get', 'k'];
const MAJOR = ['get', 'major'];

/** Opacitat de cada classe segons el zoom: de lluny només les de 4 hPa; al 6, també les de 2; al 7, totes. */
export const ISOBAR_OPACITY = [
  'step', ['zoom'],
  ['case', ['==', K, 4], 1, 0],
  ISOBAR_STEP2_ZOOM, ['match', K, 4, 1, 2, 0.9, 0],
  ISOBAR_STEP1_ZOOM, ['match', K, 4, 1, 2, 0.9, 0.8]
] as const;

/** Gruix: més gruixuda cada 20 hPa; les de 2 i 1 hPa, més fines. */
// Les d'1 hPa, prou gruixudes per veure's damunt del satèl·lit.
export const ISOBAR_WIDTH = ['case', MAJOR, 1.9, ['match', K, 4, 1.3, 2, 1.1, 0.95]] as const;
export const ISOBAR_HALO_WIDTH = ['case', MAJOR, 4.2, ['match', K, 4, 3.3, 2, 3.0, 2.8]] as const;

/** Número de la línia, només per a les que es veuen a aquest zoom (un text buit no es col·loca). */
export const ISOBAR_LABEL = [
  'step', ['zoom'],
  ['case', ['==', K, 4], ['to-string', ['get', 'value']], ''],
  ISOBAR_STEP2_ZOOM, ['case', ['==', K, 1], '', ['to-string', ['get', 'value']]],
  ISOBAR_STEP1_ZOOM, ['to-string', ['get', 'value']]
] as const;

// --- Estil dels centres ---
// Les capes de símbols es calculen al zoom enter de cada tessel·la (de Z a Z+1 es veu la de Z): cada graó mira el
// mig del seu tram.
const CENTRE_ZOOMS = [3, 4, 5, 6, 7, 8, 9];

/**
 * Lletra (A/B, H/L... segons l'idioma) i, a sota, la pressió central. Surt si el centre domina prou tros de pantalla
 * a aquest zoom i si és prou fons per a les línies que s'hi veuen: un quart del seu interval (1 hPa amb línies cada 4;
 * de prop, MIN_CENTRE_DEPTH). Amb la meitat, un anell tancat de l'Atlàntic es quedava sense lletra.
 */
export const isobarCentreText = (high: string, low: string) => {
  const label = [
    'format',
    ['match', ['get', 'kind'], 'H', high, low], { 'font-scale': 1 },
    '\n', {},
    ['to-string', ['get', 'value']], { 'font-scale': 0.55 }
  ];
  const at = (z: number) => [
    'case',
    ['all', ['<=', ['get', 'minzoom'], z + 0.5], ['>=', ['get', 'depth'], Math.max(MIN_CENTRE_DEPTH, isobarStepForZoom(z) / 4)]],
    label,
    ''
  ];
  return ['step', ['zoom'], at(2), ...CENTRE_ZOOMS.flatMap((z) => [z, at(z)])];
};

export const isobarCentreColor = (theme: IsobarTheme) =>
  ['match', ['get', 'kind'], 'H', ISOBAR_COLORS[theme].high, ISOBAR_COLORS[theme].low];

/** Si dues lletres xoquen, queda la del sistema més gran; a igual mida, la del més fons. */
export const ISOBAR_CENTRE_SORT = ['-', ['get', 'minzoom'], ['*', 0.01, ['get', 'depth']]];
