// src/utils/coldCores.ts
// Nuclis freds de la temperatura a 500 hPa: el centre de cada embossament d'aire fred, amb la temperatura més freda
// del voltant («-31°»), damunt de la capa Temperatura «En alçada». Es busquen com les baixes de les isobares
// (findCentres, utils/isobars.ts), però només els mínims i amb una fondària en graus:
// - aïllament: fins on el nucli és el punt més fred del voltant; decideix des de quin zoom surt el número, com les
//   lletres de les isobares (de lluny, només els embossaments grans);
// - fondària: quant més calenta és, com a mínim, tota la volta d'un cercle al voltant. Amb COLD_CORE_MIN_DEPTH graus,
//   el nucli té almenys una isoterma tancada a 1,5 °C més: un embossament, no una llengua d'aire fred oberta cap al
//   nord.
// Calibrat amb l'ECMWF del 20-12-2026: el nucli de −29 °C sota la baixa de França té 1,7 °C de fondària (entre 1,1 i
// 2,5 °C en els dies següents, i de 4,5 a 6,3 °C quan es despenja dimarts); al món, Sibèria (7,4), el Labrador (5) o el
// Pacífic nord-est (2,2). Als tròpics la temperatura a 500 hPa gairebé no canvia i hi surten clots d'1 a 1,6 °C que no
// són embossaments: per això només a partir de COLD_CORE_MIN_LAT, on ja hi ha les DANA subtropicals (les Canàries).
// El valor és el del camp sense suavitzar (el suavitzat escalfa els nuclis petits uns quants graus), arrodonit a
// graus enters; al mapa, amb la unitat de l'app.
import { centreMinZoom, findCentres, smoothGrid, ISOBAR_DOMAIN, type Bounds, type IsobarGrid } from './isobars';
import type { WeatherUnit } from './formatters';

/** Mateix model i fitxers que la temperatura a 500 hPa i les isohipses (ECMWF de 0,25°). */
export const COLD_CORE_DOMAIN = ISOBAR_DOMAIN;
export const COLD_CORE_VARIABLE = 'temperature_500hPa';
/** Suavitzat (km) on es busquen els nuclis: treu el soroll d'una cel·la sense aplanar els embossaments. */
export const COLD_CORE_SMOOTH_KM = 50;
/** Fondària mínima (°C): una isoterma tancada a 1,5 °C més que el nucli. */
export const COLD_CORE_MIN_DEPTH = 1.5;
/** Latitud mínima (graus, nord o sud): més avall, els tròpics. */
export const COLD_CORE_MIN_LAT = 25;

export interface ColdCoreFeature {
  type: 'Feature';
  /** Temperatura del nucli (°C, enter), fondària (°C) i zoom des del qual surt. */
  properties: { value: number; depth: number; minzoom: number };
  geometry: { type: 'Point'; coordinates: [number, number] };
}
export interface ColdCoreCollection {
  type: 'FeatureCollection';
  features: ColdCoreFeature[];
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Nuclis freds d'una graella de temperatura (°C), només els de dins d'`inner` si n'hi ha. */
export function buildColdCores(grid: IsobarGrid, inner?: Bounds): ColdCoreCollection {
  const smooth = smoothGrid(grid.values, grid.nx, grid.ny, grid.lat0, grid.dx, grid.dy, COLD_CORE_SMOOTH_KM);
  const features = findCentres(grid.values, smooth, grid, inner, { only: 'L', minDepth: COLD_CORE_MIN_DEPTH })
    .filter((c) => Math.abs(c.lat) >= COLD_CORE_MIN_LAT)
    .map((c): ColdCoreFeature => ({
      type: 'Feature',
      properties: { value: c.value, depth: c.depth, minzoom: round2(centreMinZoom(c.isolationKm, c.lat)) },
      geometry: { type: 'Point', coordinates: [round4(c.lon), round4(c.lat)] }
    }));
  return { type: 'FeatureCollection', features };
}

// --- Estil ---
// Com les lletres de les isobares: les capes de símbols es calculen al zoom enter de cada tessel·la, i cada graó mira
// el mig del seu tram.
const CORE_ZOOMS = [2, 3, 4, 5, 6, 7, 8, 9];

/** «-31°» (o «-24°» en °F), arrodonit com la resta de l'app; només si el nucli domina prou pantalla a aquest zoom. */
export const coldCoreText = (unit: WeatherUnit) => {
  const value = ['get', 'value'];
  const degrees = unit === 'F' ? ['round', ['+', ['*', value, 1.8], 32]] : value;
  const label = ['concat', ['to-string', degrees], '°'];
  const at = (z: number) => ['case', ['<=', ['get', 'minzoom'], z + 0.5], label, ''];
  return ['step', ['zoom'], at(1), ...CORE_ZOOMS.flatMap((z) => [z, at(z)])];
};

/** Si dos números xoquen, queda el de l'embossament més gran; a igual mida, el del més fons. */
export const COLD_CORE_SORT = ['-', ['get', 'minzoom'], ['*', 0.01, ['get', 'depth']]];

/** Blanc amb vorell fosc: es llegeix damunt de tots els colors de la paleta, del lila al vermell. */
export const COLD_CORE_COLORS = { text: '#ffffff', halo: 'rgba(15,23,42,0.92)' } as const;
