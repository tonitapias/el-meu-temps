// src/utils/isotherms.ts
// Isotermes de 850 hPa damunt de la capa Temperatura a 850 hPa: les línies que es miren als mapes d'aquest nivell.
// - 0 °C: amb precipitació, la neu cau cap als 1.000–1.300 m.
// - -5 °C: neu a cotes baixes.
// - 20 °C: calor forta (a l'estiu, 35 °C o més a terra).
// Són regles de cop d'ull, no la cota de neu: hi compten també la humitat i la intensitat de la precipitació.
// Es tracen com les isobares (utils/isobars.ts): el camp de l'ECMWF de 0,25° suavitzat, marching squares cada 5 °C i
// Chaikin, i només es queden aquests valors. Damunt de les serralades altes el nivell queda sota terra i el model en
// dona un valor extrapolat: les línies hi passen igualment (ho diu la llegenda), però els anells de menys de
// ISOTHERM_MIN_RING_KM de volta (uns 80 km d'ample, tres cel·les de la graella), no surten: són a la resolució del model
// i sovint soroll del relleu. El 20-12-2026, l'anell més petit sobre Europa (la bossa freda del centre de França) en
// feia uns 300. Tampoc als tròpics: allà fa uns 20 °C a 850 hPa tot l'any, i la línia de 20 °C hi fa ziga-zagues que
// no volen dir res. Com els nuclis freds, a partir de ISOTHERM_MIN_LAT.
import { chaikin, contourGrid, lineRows, smoothGrid, ISOBAR_DOMAIN, type IsobarGrid } from './isobars';
import type { WeatherUnit } from './formatters';

/** Mateix model i fitxers que la temperatura a 850 hPa (ECMWF de 0,25°). */
export const ISOTHERM_DOMAIN = ISOBAR_DOMAIN;
export const ISOTHERM_VARIABLE = 'temperature_850hPa';
/** Les línies que es dibuixen (°C). Han de ser múltiples de ISOTHERM_TRACE_STEP. */
export const ISOTHERM_LEVELS: readonly number[] = [-5, 0, 20];
const ISOTHERM_TRACE_STEP = 5;
/** Suavitzat (km): treu el soroll d'una cel·la (les valls i les serralades) sense esborrar els fronts. */
export const ISOTHERM_SMOOTH_KM = 40;
/** Volta mínima d'un anell tancat (km): més petit, és soroll del relleu. */
export const ISOTHERM_MIN_RING_KM = 250;
/** Latitud mínima (graus, nord o sud): més avall, els tròpics. */
export const ISOTHERM_MIN_LAT = 25;
const KM_PER_DEG = 111.2;

export interface IsothermFeature {
  type: 'Feature';
  /** Temperatura de la línia (°C). */
  properties: { value: number };
  geometry: { type: 'LineString'; coordinates: [number, number][] };
}
export interface IsothermCollection {
  type: 'FeatureCollection';
  features: IsothermFeature[];
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Llargada (km) d'una línia en coordenades de la graella. */
const lengthKm = (points: number[], grid: IsobarGrid): number => {
  let km = 0;
  for (let i = 2; i < points.length; i += 2) {
    const lat = grid.lat0 + points[i + 1] * grid.dy;
    const dxKm = (points[i] - points[i - 2]) * grid.dx * KM_PER_DEG * Math.cos((lat * Math.PI) / 180);
    const dyKm = (points[i + 1] - points[i - 1]) * grid.dy * KM_PER_DEG;
    km += Math.hypot(dxKm, dyKm);
  }
  return km;
};

/** Suavitza, traça i arrodoneix les isotermes de ISOTHERM_LEVELS, en longitud i latitud, fora dels tròpics. */
export function buildIsotherms(grid: IsobarGrid, iterations: number): IsothermCollection {
  const smooth = smoothGrid(grid.values, grid.nx, grid.ny, grid.lat0, grid.dx, grid.dy, ISOTHERM_SMOOTH_KM);
  const rows = lineRows(grid, smooth);
  const features: IsothermFeature[] = [];
  const push = (value: number, coordinates: [number, number][]) => {
    if (coordinates.length >= 2) features.push({ type: 'Feature', properties: { value }, geometry: { type: 'LineString', coordinates } });
  };
  for (const line of contourGrid(rows.values, rows.nx, rows.ny, ISOTHERM_TRACE_STEP)) {
    // + 0: el 0 de sota zero (-0) també és el 0.
    const value = Math.round(line.value) + 0;
    if (!ISOTHERM_LEVELS.includes(value) || line.points.length < 4) continue;
    if (line.closed && lengthKm(line.points, rows) < ISOTHERM_MIN_RING_KM) continue;
    const pts = chaikin(line.points, line.closed, iterations);
    // Es talla on entra als tròpics: en surten trossos oberts.
    let run: [number, number][] = [];
    for (let i = 0; i < pts.length; i += 2) {
      const lat = rows.lat0 + pts[i + 1] * rows.dy;
      if (Math.abs(lat) < ISOTHERM_MIN_LAT) {
        push(value, run);
        run = [];
        continue;
      }
      run.push([round4(rows.lon0 + pts[i] * rows.dx), round4(lat)]);
    }
    push(value, run);
  }
  return { type: 'FeatureCollection', features };
}

// --- Estil ---
/** Número de la línia amb la unitat de l'app («0°», «-5°»; en °F, «32°», «23°»), com el valor d'un punt. */
export const isothermText = (unit: WeatherUnit) => {
  const degrees = unit === 'F' ? ['round', ['+', ['*', ['get', 'value'], 1.8], 32]] : ['get', 'value'];
  return ['concat', ['to-string', degrees], '°'];
};

// A ratlles, perquè no es confonguin amb les isobares (contínues) si totes dues capes són enceses; la de 0 °C, més
// gruixuda. Blanques amb un vorell fosc, que es llegeixen damunt de tots els colors de la paleta.
export const ISOTHERM_COLORS = { line: 'rgba(255,255,255,0.95)', halo: 'rgba(15,23,42,0.5)', text: '#ffffff', textHalo: 'rgba(15,23,42,0.9)' };
export const ISOTHERM_WIDTH = ['case', ['==', ['get', 'value'], 0], 2.2, 1.6] as const;
export const ISOTHERM_HALO_WIDTH = ['case', ['==', ['get', 'value'], 0], 4.4, 3.4] as const;
/** Ratlles i espais, en gruixos de línia. */
export const ISOTHERM_DASH = [2.5, 1.6];
