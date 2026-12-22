// src/utils/radarSampling.ts
//
// Mostreig puntual del radar: donat un lat/lon, llegim el píxel exacte de la
// tessel·la PNG de radar (sense muntar cap mapa) i el traduïm a una
// estimació de precipitació. Serveix per detectar quan el radar veu pluja
// real que la previsió no té en aquest moment (useRadarRealityCheck.ts).

// Taula oficial dBZ -> RGBA de l'esquema "NEXRAD Level III" (id 6 a l'API de
// RainViewer/LibreWXR, el que fan servir el mapa i aquest mostreig).
// Extreta literalment de rainviewer.com/files/rainviewer_api_colors_table.csv
// (columna "NEXRAD Level III"). Per sota de 0 dBZ tot és transparent (a=0).
// Només val per a tessel·les SENSE l'opció de neu (RADAR_TILE_OPTIONS).
const NEXRAD_LEVEL3_PALETTE: ReadonlyArray<readonly [dbz: number, r: number, g: number, b: number, a: number]> = [
  [-32,0,0,0,0],[-31,0,0,0,0],[-30,0,0,0,0],[-29,0,0,0,0],[-28,0,0,0,0],[-27,0,0,0,0],[-26,0,0,0,0],[-25,0,0,0,0],
  [-24,0,0,0,0],[-23,0,0,0,0],[-22,0,0,0,0],[-21,0,0,0,0],[-20,0,0,0,0],[-19,0,0,0,0],[-18,0,0,0,0],[-17,0,0,0,0],
  [-16,0,0,0,0],[-15,0,0,0,0],[-14,0,0,0,0],[-13,0,0,0,0],[-12,0,0,0,0],[-11,0,0,0,0],[-10,0,0,0,0],[-9,0,0,0,0],
  [-8,0,0,0,0],[-7,0,0,0,0],[-6,0,0,0,0],[-5,0,0,0,0],[-4,0,0,0,0],[-3,0,0,0,0],[-2,0,0,0,0],[-1,0,0,0,0],
  [0,4,233,231,255],[1,3,234,231,255],[2,2,235,231,255],[3,1,236,231,255],[4,0,237,231,255],[5,0,239,231,255],
  [6,0,222,234,255],[7,0,205,237,255],[8,0,189,240,255],[9,0,172,243,255],[10,0,156,247,255],[11,0,124,247,255],
  [12,0,93,247,255],[13,0,62,247,255],[14,0,31,247,255],[15,0,0,247,255],[16,0,51,197,255],[17,0,102,148,255],
  [18,0,153,98,255],[19,0,204,49,255],[20,0,255,0,255],[21,0,240,0,255],[22,1,226,1,255],[23,1,211,1,255],
  [24,2,197,2,255],[25,3,183,3,255],[26,4,169,3,255],[27,5,155,3,255],[28,6,142,4,255],[29,7,128,4,255],
  [30,8,115,5,255],[31,57,143,4,255],[32,106,171,3,255],[33,156,199,2,255],[34,205,227,0,255],[35,255,255,0,255],
  [36,251,245,0,255],[37,247,235,0,255],[38,243,225,0,255],[39,239,215,0,255],[40,236,206,0,255],[41,239,194,0,255],
  [42,243,182,0,255],[43,246,170,0,255],[44,250,158,0,255],[45,254,147,0,255],[46,254,117,0,255],[47,254,88,0,255],
  [48,254,58,0,255],[49,254,29,0,255],[50,255,0,0,255],[51,241,0,0,255],[52,228,0,0,255],[53,215,0,0,255],
  [54,202,0,0,255],[55,189,0,0,255],[56,189,0,0,255],[57,189,0,0,255],[58,189,0,0,255],[59,189,0,0,255],
  [60,189,0,0,255],[61,202,0,50,255],[62,215,0,101,255],[63,228,0,152,255],[64,241,0,203,255],[65,254,0,254,255],
  [66,234,16,242,255],[67,214,32,231,255],[68,195,49,220,255],[69,175,65,209,255],[70,156,82,198,255],
  [71,175,116,209,255],[72,195,150,220,255],[73,214,185,231,255],[74,234,219,242,255],[75,254,254,254,255],
  [76,254,254,254,255],[77,254,254,254,255],[78,254,254,254,255],[79,254,254,254,255],[80,255,255,255,255],
  [81,255,255,255,255],[82,255,255,255,255],[83,255,255,255,255],[84,255,255,255,255],[85,255,255,255,255],
  [86,255,255,255,255],[87,255,255,255,255],[88,255,255,255,255],[89,255,255,255,255],[90,255,255,255,255],
  [91,255,255,255,255],[92,255,255,255,255],[93,255,255,255,255],[94,255,255,255,255],[95,255,255,255,255],
];

// Únicament entrades amb eco real (a>0) — per sota són totes idèntiques (transparents).
const OPAQUE_PALETTE = NEXRAD_LEVEL3_PALETTE.filter(([, , , , a]) => a > 0);

export interface TileCoord {
  z: number;
  x: number;
  y: number;
  /** Posició del punt (lat/lon) en píxels dins la tessel·la (0..tileSize). */
  px: number;
  py: number;
}

/**
 * Zoom de mostreig per a cada servidor. RainViewer no passa del 7: al zoom 8 respon 200 amb una imatge grisa
 * "Zoom Level Not Supported" (comprovat el 26-10-2026), que llegida com a píxel de radar semblaria pluja. El mapa ja ho
 * evita amb maxzoom: 7 (useRadarAnimation); LibreWXR serveix el 8.
 */
export function sampleZoomForHost(host: string): number {
  return /rainviewer\.com/i.test(host) ? 7 : 8;
}

/**
 * Opcions de les tessel·les de radar ({smooth}_{snow}) del mapa i del mostreig:
 * suavitzat sí, neu NO. Amb snow=1 la neu surt amb uns blaus propis (la taula
 * oficial diu, malament, que en l'esquema 6 són els de la pluja): la neu
 * moderada té el mateix blau que la pluja feble (es confonien al mapa) i el
 * mostreig, que descodifica amb la taula de la pluja, llegia la neu feble
 * (~0,2 mm/h) com ~74 dBZ (~1.500 mm/h) i la moderada com si no hi hagués res
 * (mesurat l'11-11 sobre 186.394 píxels de neu reals). Sense neu, el color
 * només diu la intensitat, com als radars del Meteocat i de l'AEMET.
 */
export const RADAR_TILE_OPTIONS = '1_0';

/** URL de la tessel·la de 512 px amb l'esquema de colors NEXRAD Level III (6), el que descodifica rgbaToClosestDbz. */
export function radarTileUrl(host: string, path: string, tile: { z: number; x: number; y: number }): string {
  return `${host}${path}/512/${tile.z}/${tile.x}/${tile.y}/6/${RADAR_TILE_OPTIONS}.png`;
}

/**
 * Web Mercator estàndard: converteix lat/lon a coordenades de tessel·la
 * (x, y, z) i a la posició en píxels dins d'aquella tessel·la.
 */
export function lonLatToTile(lon: number, lat: number, zoom: number, tileSize = 512): TileCoord {
  const latRad = (lat * Math.PI) / 180;
  const n = 2 ** zoom;
  const xFloat = ((lon + 180) / 360) * n;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const x = Math.floor(xFloat);
  const y = Math.floor(yFloat);
  const px = Math.floor((xFloat - x) * tileSize);
  const py = Math.floor((yFloat - y) * tileSize);

  return { z: zoom, x, y, px, py };
}

/**
 * Troba el dBZ més proper a un color RGBA donat, cercant la mínima distància
 * euclidiana en RGB dins la paleta NEXRAD Level III. Retorna `null` si el
 * píxel és (pràcticament) transparent: cap eco de radar en aquest punt.
 */
export function rgbaToClosestDbz(r: number, g: number, b: number, a: number): number | null {
  if (a < 10) return null;

  let bestDbz = OPAQUE_PALETTE[0][0];
  let bestDist = Infinity;
  for (const [dbz, pr, pg, pb] of OPAQUE_PALETTE) {
    const dist = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestDbz = dbz;
    }
  }
  return bestDbz;
}

/**
 * Relació Marshall-Palmer estàndard (Z-R) per convertir reflectivitat (dBZ)
 * a una estimació de la intensitat de precipitació en mm/h. És una
 * aproximació generalista, no una mesura calibrada per cap radar concret.
 */
export function dbzToMmPerHour(dbz: number): number {
  if (dbz <= 0) return 0;
  const z = 10 ** (dbz / 10);
  return (z / 200) ** (1 / 1.6);
}

// Marge de seguretat: en proves en directe s'ha observat que l'`Image` d'una
// tessel·la pot no disparar mai `onload` ni `onerror` (penja la promesa
// indefinidament). Sense aquest límit, el hook que la crida es quedaria
// esperant per sempre en lloc de degradar-se a "sense dades".
const TILE_FETCH_TIMEOUT_MS = 10000;

/**
 * Els píxels RGBA del rectangle (sx, sy, width, height) d'una imatge ja carregada, o null si no es poden llegir.
 *
 * INP: es fa en carregar el tauler (la comprovació de LibreWXR encallat llegeix quatre tessel·les senceres de 512 px) i
 * abans bloquejava el fil principal just quan l'usuari començava a tocar. Ara la imatge es descodifica (i es retalla)
 * fora del fil principal amb createImageBitmap, i es llegeix d'un canvas de CPU (`willReadFrequently`), sense esperar
 * que la GPU torni els píxels. Sense createImageBitmap (navegadors antics), com abans: drawImage de la imatge.
 */
export async function readImagePixels(
  img: HTMLImageElement, sx: number, sy: number, width: number, height: number
): Promise<Uint8ClampedArray | null> {
  if (width <= 0 || height <= 0) return null;
  let bitmap: ImageBitmap | null = null;
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(img, sx, sy, width, height);
    } catch {
      bitmap = null;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap?.close();
    return null;
  }
  if (bitmap) {
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
  } else {
    ctx.drawImage(img, -sx, -sy);
  }
  return ctx.getImageData(0, 0, width, height).data;
}

/**
 * Descarrega una única tessel·la PNG i en llegeix el píxel (px, py). Els
 * hosts de radar (librewxr.net i rainviewer.com) envien
 * `Access-Control-Allow-Origin: *`, així que la lectura del canvas no queda
 * "tainted". Mai llença ni queda penjada indefinidament: qualsevol error
 * (xarxa, CORS, 404, timeout) retorna `null`.
 */
export function fetchTilePixel(tileUrl: string, px: number, py: number): Promise<[number, number, number, number] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: [number, number, number, number] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    };
    const timeoutId = setTimeout(() => settle(null), TILE_FETCH_TIMEOUT_MS);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => settle(null);

    img.onload = () => {
      readImagePixels(img, px, py, 1, 1)
        .then((data) => settle(data ? [data[0], data[1], data[2], data[3]] : null))
        .catch(() => settle(null));
    };

    img.src = tileUrl;
  });
}

/** Km que fa un píxel d'una tessel·la Web Mercator a aquesta latitud (d'est a oest; de nord a sud és el mateix). */
export function kmPerTilePixel(lat: number, zoom: number, tileSize = 512): number {
  return (40075.016686 * Math.cos((lat * Math.PI) / 180)) / (2 ** zoom * tileSize);
}

/**
 * Fracció dels píxels d'un cercle (centre (cx, cy), radi radiusPx) d'una imatge RGBA de width x height on el radar
 * veu una pluja d'almenys minMmPerHour. Només compta els píxels que són dins la imatge: si el lloc és a la vora de
 * la tessel·la, el cercle hi queda retallat i la fracció és la de la part que s'hi veu.
 */
export function rainFractionAround(
  rgba: Uint8ClampedArray, width: number, height: number,
  cx: number, cy: number, radiusPx: number, minMmPerHour: number
): number {
  const mmByColor = new Map<number, number>();
  const r2 = radiusPx * radiusPx;
  let total = 0;
  let rainy = 0;
  for (let y = Math.max(0, cy - radiusPx); y <= Math.min(height - 1, cy + radiusPx); y++) {
    for (let x = Math.max(0, cx - radiusPx); x <= Math.min(width - 1, cx + radiusPx); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
      total++;
      const i = (y * width + x) * 4;
      if (rgba[i + 3] < 10) continue;
      const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
      let mm = mmByColor.get(key);
      if (mm === undefined) {
        const dbz = rgbaToClosestDbz(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
        mm = dbz === null ? 0 : dbzToMmPerHour(dbz);
        mmByColor.set(key, mm);
      }
      if (mm >= minMmPerHour) rainy++;
    }
  }
  return total ? rainy / total : 0;
}

export interface TileSample {
  /** El píxel del lloc. */
  pixel: [number, number, number, number];
  /** Vegeu rainFractionAround. */
  rainFraction: number;
}

/**
 * Com fetchTilePixel (mateixes garanties: mai llença ni queda penjada; null si no es pot llegir), però a més del
 * píxel del lloc diu quina part del voltant (radi radiusPx) té pluja: només es llegeix aquest tros de la tessel·la.
 */
export function fetchTileSample(
  tileUrl: string, px: number, py: number, radiusPx: number, minMmPerHour: number
): Promise<TileSample | null> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: TileSample | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    };
    const timeoutId = setTimeout(() => settle(null), TILE_FETCH_TIMEOUT_MS);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => settle(null);
    img.onload = () => {
      const x0 = Math.max(0, px - radiusPx);
      const y0 = Math.max(0, py - radiusPx);
      const width = Math.min(img.naturalWidth - 1, px + radiusPx) - x0 + 1;
      const height = Math.min(img.naturalHeight - 1, py + radiusPx) - y0 + 1;
      readImagePixels(img, x0, y0, width, height)
        .then((data) => {
          if (!data) return settle(null);
          const cx = px - x0;
          const cy = py - y0;
          const i = (cy * width + cx) * 4;
          settle({
            pixel: [data[i], data[i + 1], data[i + 2], data[i + 3]],
            rainFraction: rainFractionAround(data, width, height, cx, cy, radiusPx, minMmPerHour)
          });
        })
        .catch(() => settle(null));
    };
    img.src = tileUrl;
  });
}

// --- LibreWXR "encallat" ---
// 2026-11-12: LibreWXR publicava una hora nova cada 10 min, però la imatge
// d'Europa no canviava (en 2 h, el 0 % dels píxels amb eco a Alemanya, el
// nord de França i el Regne Unit; el 21 % a Catalunya), mentre que als EUA
// canviava el 99,5 % i a RainViewer el 97-99 % arreu. El mapa animava una
// imatge quieta amb hores falses i els avisos llegien pluja antiga. Es
// compara la primera i l'última imatge de la línia temporal (~2 h) a la
// tessel·la del lloc.

/** Zoom de la tessel·la que es compara: ~1.000 km de costat a latituds mitjanes. */
export const STUCK_CHECK_ZOOM = 5;
const STUCK_TILE_TIMEOUT_MS = 4000;
// Per sota d'aquests píxels amb eco (de 262.144) no hi ha prou pluja per jutjar.
const STUCK_MIN_WET = 300;

/**
 * Tots els píxels RGBA d'una tessel·la. Mateixes garanties que
 * fetchTilePixel: mai llença ni queda penjada; null si no es pot llegir.
 */
export function fetchTileRgba(tileUrl: string, timeoutMs = STUCK_TILE_TIMEOUT_MS): Promise<Uint8ClampedArray | null> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: Uint8ClampedArray | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    };
    const timeoutId = setTimeout(() => settle(null), timeoutMs);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => settle(null);
    img.onload = () => {
      readImagePixels(img, 0, 0, img.naturalWidth, img.naturalHeight)
        .then(settle)
        .catch(() => settle(null));
    };
    img.src = tileUrl;
  });
}

export interface FrameChange {
  /** Píxels amb eco en alguna de les dues imatges. */
  wet: number;
  /** D'aquests, quants tenen un color diferent a cada imatge. */
  changed: number;
}

export function compareFrames(a: Uint8ClampedArray, b: Uint8ClampedArray): FrameChange {
  if (a.length !== b.length) return { wet: 0, changed: 0 };
  let wet = 0;
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0 && b[i + 3] === 0) continue;
    wet++;
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) changed++;
  }
  return { wet, changed };
}

/**
 * LibreWXR és encallat si, amb prou pluja a la zona, la seva imatge gairebé
 * no ha canviat en ~2 h (< 5 %), o si ha canviat menys de la meitat mentre
 * la de RainViewer, a la mateixa zona, ha canviat almenys el 80 %. Sense
 * prou dades per jutjar, no ho és.
 */
export function isLibreWxrStuck(lw: FrameChange | null, rv: FrameChange | null): boolean {
  if (!lw || lw.wet < STUCK_MIN_WET) return false;
  const lwRatio = lw.changed / lw.wet;
  if (lwRatio < 0.05) return true;
  if (!rv || rv.wet < STUCK_MIN_WET) return false;
  return rv.changed / rv.wet >= 0.8 && lwRatio < 0.5;
}

type TimedSource = { host: string; radar?: { past?: Array<{ path: string; time: number | null }> } };

// --- LibreWXR sense imatges ---
// 2026-09-17: durant més de dues hores LibreWXR va publicar la llista d'hores, però cap imatge no arribava (la petició
// quedava penjada). El mapa quedava sense pluja, com si no plogués. Les seves imatges triguen de 0,1 a 0,7 s, també les
// que ha de generar (mesurat el 22-12 en vuit llocs), i pesen el doble o el triple que les de RainViewer.
/** Espera abans del segon intent: un error d'un moment no vol dir que les imatges no arribin. */
export const TILES_RECHECK_MS = 2000;
// Més llarga que la de la comparació: amb una connexió fluixa, les quatre imatges alhora poden no arribar en 4 s.
const TILES_RECHECK_TIMEOUT_MS = 6000;

/** true si la imatge arriba (sense llegir-ne els píxels). Mai llença ni queda penjada. */
function tileArrives(tileUrl: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const timeoutId = setTimeout(() => resolve(false), timeoutMs);
    const settle = (arrived: boolean) => {
      clearTimeout(timeoutId);
      resolve(arrived);
    };
    img.crossOrigin = 'anonymous';
    img.onload = () => settle(true);
    img.onerror = () => settle(false);
    img.src = tileUrl;
  });
}

/**
 * Segon intent quan no s'han pogut llegir les imatges de LibreWXR. true: la més nova no arriba i la de RainViewer sí;
 * false: arriba; null: no n'arriba cap de les dues (la connexió és la que falla) i no se sap.
 */
export async function areLibreWxrTilesDown(lw: TimedSource, rv: TimedSource, lat: number, lon: number): Promise<boolean | null> {
  await new Promise((resolve) => setTimeout(resolve, TILES_RECHECK_MS));
  const tile = lonLatToTile(lon, lat, STUCK_CHECK_ZOOM);
  const [lwArrives, rvArrives] = await Promise.all([lw, rv].map((source) => {
    const past = source.radar?.past ?? [];
    return past.length > 0
      && tileArrives(radarTileUrl(source.host, past[past.length - 1].path, tile), TILES_RECHECK_TIMEOUT_MS);
  }));
  if (lwArrives) return false;
  return rvArrives ? true : null;
}

/** Canvi entre la primera i l'última imatge de la font a la tessel·la del lloc; null si no es pot mesurar. */
export async function measureFrameChange(source: TimedSource, lat: number, lon: number): Promise<FrameChange | null> {
  const frames = (source.radar?.past ?? []).filter((f) => f.time !== null);
  if (frames.length < 2) return null;
  const tile = lonLatToTile(lon, lat, STUCK_CHECK_ZOOM);
  const [first, last] = await Promise.all([
    fetchTileRgba(radarTileUrl(source.host, frames[0].path, tile)),
    fetchTileRgba(radarTileUrl(source.host, frames[frames.length - 1].path, tile))
  ]);
  return first && last ? compareFrames(first, last) : null;
}
