// src/utils/radarSampling.ts
//
// Mostreig puntual del radar: donat un lat/lon, llegim el píxel exacte de la
// tessel·la PNG de radar (sense muntar cap mapa) i el traduïm a una
// estimació de precipitació. Serveix per detectar quan el radar veu pluja
// real que la previsió no té en aquest moment (useRadarRealityCheck.ts).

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
 * Opcions de les tessel·les de radar ({smooth}_{snow}) que dibuixa el mapa:
 * suavitzat sí, neu NO (per llegir-ne valors, radarValueTileUrl). Amb snow=1 la neu surt amb uns blaus propis (la taula
 * oficial diu, malament, que en l'esquema 6 són els de la pluja): la neu
 * moderada té el mateix blau que la pluja feble i es confonien. Sense neu, el color
 * només diu la intensitat, com als radars del Meteocat i de l'AEMET.
 */
export const RADAR_TILE_OPTIONS = '1_0';

/**
 * URL de la tessel·la de 512 px amb els colors del mapa (l'esquema 6, NEXRAD Level III): per comparar imatges (measureFrameChange)
 * o saber si arriben, no per llegir-ne valors.
 */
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

// Paleta "Universal Blue", l'única que serveix RainViewer (vegeu useRadarData): els colors de la seva taula oficial on
// canvia de pendent. Entre dos punts seguits varia de manera lineal; de 14 a 15 dBZ, de 34 a 35, etc., hi ha un salt.
type ColorStop = readonly [dbz: number, r: number, g: number, b: number];
const RAINVIEWER_STOPS: ReadonlyArray<ColorStop> = [
  [5, 146, 136, 113], [10, 206, 192, 135], [14, 222, 208, 151], [15, 136, 221, 238], [20, 0, 163, 224], [25, 0, 119, 170],
  [30, 0, 85, 136], [34, 0, 71, 104], [35, 255, 238, 0], [40, 255, 170, 0], [44, 255, 129, 0], [45, 255, 68, 0],
  [50, 193, 0, 0], [54, 93, 0, 0], [55, 255, 170, 255], [60, 255, 119, 255], [64, 255, 78, 255], [65, 255, 255, 255]
];

// Amb l'opció de neu, la neu hi va en blaus que s'enfosqueixen i la barreja de pluja i neu, en roses (la barreja no és a la
// taula oficial). Mesurat el 22-12-2026 comparant, píxel a píxel, les mateixes tessel·les amb l'opció i sense.
const RAINVIEWER_SNOW_STOPS: ReadonlyArray<ColorStop> = [
  [-6, 207, 255, 255], [10, 191, 255, 255], [15, 159, 223, 255], [25, 95, 159, 255], [50, 15, 79, 255], [55, 0, 63, 255], [65, 0, 31, 255]
];
const RAINVIEWER_MIXED_STOPS: ReadonlyArray<ColorStop> = [[-10, 255, 255, 255], [40, 255, 70, 126]];
/**
 * Per sota de 5 dBZ (0,07 mm/h), RainViewer pinta la pluja gairebé transparent i en grisos que no són a la taula: el punt més
 * proper en seria el blau fosc de 34 dBZ (4,9 mm/h). 23.000 dels 289.000 píxels comprovats eren així.
 */
const RAINVIEWER_MIN_ALPHA = 73;

/** El punt més proper d'una paleta feta de trams lineals, i a quina distància (al quadrat) queda. */
function closestStop(stops: ReadonlyArray<ColorStop>, r: number, g: number, b: number): { dbz: number; dist: number } {
  let bestDbz = stops[0][0];
  let bestDist = Infinity;
  for (let i = 1; i < stops.length; i++) {
    const [d0, r0, g0, b0] = stops[i - 1];
    const [d1, r1, g1, b1] = stops[i];
    const vr = r1 - r0, vg = g1 - g0, vb = b1 - b0;
    const f = Math.max(0, Math.min(1, ((r - r0) * vr + (g - g0) * vg + (b - b0) * vb) / (vr * vr + vg * vg + vb * vb)));
    const dist = (r - r0 - f * vr) ** 2 + (g - g0 - f * vg) ** 2 + (b - b0 - f * vb) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestDbz = d0 + f * (d1 - d0);
    }
  }
  return { dbz: bestDbz, dist: bestDist };
}

/**
 * La tessel·la per llegir valors (no és la que es dibuixa): sense suavitzar i amb l'opció de neu.
 *
 * El color del mapa no serveix per dir els mm/h: l'esquema 6 va a graons de 5 dBZ, i de cada color només se'n sap el
 * mínim (el verd fosc va de 2,7 a 5,6 mm/h). Llegint-lo, la barra es quedava un 23 % curta de mitjana, i fins a gairebé la
 * meitat (139.000 píxels, 22-12-2026). L'esquema 0 de LibreWXR ho porta exacte: el gris és el dBZ + 32, amb 128 més si
 * és neu. Sense suavitzar, perquè barrejar el gris de la pluja amb el de la neu dona valors que no existeixen; amb el
 * color pintat (suavitzat) coincideix el graó al 87 % dels píxels, i al 95 % amb un graó de marge. RainViewer no fa cas de
 * l'esquema: hi surten els seus colors, amb la neu a part.
 * `query`: el de les imatges projectades (projectionQuery, utils/radarTimeline.ts).
 */
export const radarValueTileUrl = (host: string, path: string, tile: { z: number; x: number; y: number }, query = ''): string =>
  `${host}${path}/512/${tile.z}/${tile.x}/${tile.y}/0/0_1.png${query}`;

/** Què hi ha en un píxel de radarValueTileUrl: 0 dBZ, sense eco. */
export interface RadarEcho { dbz: number; snow: boolean }

const NO_ECHO: RadarEcho = { dbz: 0, snow: false };

/**
 * Llegeix un píxel de radarValueTileUrl; null si no és de l'escala que toca (no se sap, que no vol dir sec).
 *
 * La neu la marca el servidor, amb la temperatura dels models. Comprovat el 22-12-2026: a 41 aeroports amb pluja o neu
 * observada i eco, encerta 37; a Europa, per sota de 0 °C sempre en diu neu. A Sibèria i al nord del Canadà no la marca ni a
 * -40 °C: `snow: false` vol dir «no consta que sigui neu», no «és pluja».
 * `source`: el servidor o l'adreça de la tessel·la (cada servidor té la seva escala).
 */
export function echoOfPixel(source: string, [r, g, b, a]: readonly [number, number, number, number]): RadarEcho | null {
  if (a < 10) return NO_ECHO;
  if (/rainviewer\.com/i.test(source)) {
    if (a < RAINVIEWER_MIN_ALPHA) return NO_ECHO;
    const rain = closestStop(RAINVIEWER_STOPS, r, g, b);
    const snow = closestStop(RAINVIEWER_SNOW_STOPS, r, g, b);
    const mixed = closestStop(RAINVIEWER_MIXED_STOPS, r, g, b);
    const best = snow.dist < rain.dist && snow.dist <= mixed.dist ? snow : mixed.dist < rain.dist ? mixed : rain;
    // Només és translúcid per sota de 15 dBZ: un lila translúcid (barreja feble) no pot ser calamarsa.
    const dbz = a < 255 ? Math.min(best.dbz, 14) : best.dbz;
    return dbz <= 0 ? NO_ECHO : { dbz, snow: best === snow };
  }
  if (r !== g || g !== b) return null;
  const dbz = (r & 127) - 32;
  return dbz <= 0 ? NO_ECHO : { dbz, snow: r >= 128 };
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
 * la tessel·la, el cercle hi queda retallat i la fracció és la de la part que s'hi veu. La imatge és la de valors
 * (radarValueTileUrl) i `source`, d'on ve (echoOfPixel).
 */
export function rainFractionAround(
  source: string, rgba: Uint8ClampedArray, width: number, height: number,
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
      // Amb l'opacitat: a RainViewer, el mateix color translúcid és menys pluja.
      const key = (rgba[i] * 0x1000000) + ((rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]);
      let mm = mmByColor.get(key);
      if (mm === undefined) {
        mm = dbzToMmPerHour(echoOfPixel(source, [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]])?.dbz ?? 0);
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
 * píxel del lloc diu quina part del voltant (radi radiusPx) té pluja: només es llegeix aquest tros de la tessel·la, que és
 * la de valors (radarValueTileUrl).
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
            rainFraction: rainFractionAround(tileUrl, data, width, height, cx, cy, radiusPx, minMmPerHour)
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
