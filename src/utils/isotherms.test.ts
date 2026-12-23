import { describe, it, expect } from 'vitest';
import { buildIsotherms, isothermText, ISOTHERM_DOMAIN, ISOTHERM_LEVELS, ISOTHERM_MIN_LAT, ISOTHERM_MIN_RING_KM, ISOTHERM_VARIABLE } from './isotherms';
import { surfaceTempModelsFor, TEMP_LEVEL_VARIABLE } from './surfaceTemperature';
import type { IsobarGrid } from './isobars';

// Temperatura a 850 hPa de prova (°C) sobre Europa a 0,25°, de 25° O a 25° E i de 35° a 65° N, files de sud a nord.
const europe = (f: (lon: number, lat: number) => number): IsobarGrid => {
  const g = { nx: 201, ny: 121, lon0: -25, lat0: 35, dx: 0.25, dy: 0.25 };
  const values = new Float32Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) values[y * g.nx + x] = f(g.lon0 + x * g.dx, g.lat0 + y * g.dy);
  return { ...g, values };
};
const valuesOf = (grid: IsobarGrid, iterations = 0) =>
  [...new Set(buildIsotherms(grid, iterations).features.map((f) => f.properties.value))].sort((a, b) => a - b);

describe('buildIsotherms', () => {
  it("d'un camp d'hivern de 10 a -15 °C de sud a nord, només les línies de -5 i 0 °C, a la seva latitud", () => {
    // 1 °C menys cada 1,2° de latitud: 0 °C a 47° N, -5 °C a 53° N.
    const g = europe((_lon, lat) => 10 - (lat - 35) / 1.2);
    const { features } = buildIsotherms(g, 0);
    expect(valuesOf(g)).toEqual([-5, 0]);
    for (const f of features) {
      const lats = f.geometry.coordinates.map(([, lat]) => lat);
      const expected = f.properties.value === 0 ? 47 : 53;
      for (const lat of lats) expect(Math.abs(lat - expected)).toBeLessThan(0.05);
      // Cada línia travessa tota la graella, d'oest a est.
      const lons = f.geometry.coordinates.map(([lon]) => lon);
      expect(Math.min(...lons)).toBeLessThanOrEqual(-24.9);
      expect(Math.max(...lons)).toBeGreaterThanOrEqual(24.9);
    }
    // El 0 és 0, no -0 (el JSON i el número de la línia).
    expect(features.some((f) => Object.is(f.properties.value, 0))).toBe(true);
  });

  it("d'un camp d'estiu de 30 a 5 °C, només la de 20 °C", () => {
    const g = europe((_lon, lat) => 30 - (lat - 35) / 1.2);
    expect(valuesOf(g)).toEqual([20]);
  });

  it('una bossa freda tancada fa línies tancades', () => {
    const g = europe((lon, lat) => 4 - 12 * Math.exp(-(((lon - 2) * 78) ** 2 + ((lat - 46) * 111) ** 2) / (2 * 300 * 300)));
    const { features } = buildIsotherms(g, 2);
    expect(features.map((f) => f.properties.value).sort((a, b) => a - b)).toEqual([-5, 0]);
    for (const f of features) {
      const c = f.geometry.coordinates;
      expect(c[0]).toEqual(c[c.length - 1]);
    }
  });

  it('sense cap dels tres valors, cap línia; amb forats a la graella, les línies no hi entren', () => {
    expect(buildIsotherms(europe(() => 8), 0).features).toEqual([]);
    expect(buildIsotherms(europe((_lon, lat) => 14 - (lat - 35) / 3), 0).features).toEqual([]);
    const holed = europe((_lon, lat) => 10 - (lat - 35) / 1.2);
    for (let y = 0; y < holed.ny; y++) for (let x = 90; x < 110; x++) holed.values[y * holed.nx + x] = NaN;
    for (const f of buildIsotherms(holed, 0).features) {
      for (const [lon] of f.geometry.coordinates) expect(lon <= -2.5 || lon >= 2.5).toBe(true);
    }
  });

  it("un anell petit (de menys de 250 km de volta), no; una bossa freda més gran, sí", () => {
    // Després del suavitzat, un clot de 3 °C i 60 km fa un anell de 0 °C d'uns 150 km de volta; un de 6 °C, d'uns 570.
    const bump = (amp: number) => europe((lon, lat) => 2 - amp * Math.exp(-(((lon - 9) * 78) ** 2 + ((lat - 42) * 111) ** 2) / (2 * 60 * 60)));
    expect(ISOTHERM_MIN_RING_KM).toBe(250);
    expect(buildIsotherms(bump(3), 0).features).toEqual([]);
    const ring = buildIsotherms(bump(6), 0).features;
    expect(ring).toHaveLength(1);
    expect(ring[0].properties.value).toBe(0);
  });

  it('als tròpics no: la línia de 20 °C es talla a 25° de latitud', () => {
    // La graella, 30° més al sud (de 5° a 35° N), amb 20 °C a 20° N i una ona que la fa entrar i sortir dels tròpics.
    const g = europe((lon, lat) => 20 - (lat - 30 - (20 + 8 * Math.sin((lon * Math.PI) / 10))) * 0.8);
    const south = { ...g, lat0: g.lat0 - 30 };
    const { features } = buildIsotherms(south, 0);
    expect(ISOTHERM_MIN_LAT).toBe(25);
    expect(features.length).toBeGreaterThan(1);
    for (const f of features) {
      expect(f.properties.value).toBe(20);
      for (const [, lat] of f.geometry.coordinates) expect(lat).toBeGreaterThanOrEqual(25);
    }
    // Tot sencer als tròpics: res.
    const tropics = { ...europe((_lon, lat) => 20 - (lat - 50) * 0.5), lat0: -15 };
    expect(buildIsotherms(tropics, 0).features).toEqual([]);
  });

  it('prop del pol s’aturen abans de la vora del mapa, com les isobares', () => {
    const nx = 41, ny = 29;
    const values = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) values[y * nx + x] = x - 12.5;
    const fc = buildIsotherms({ values, nx, ny, lon0: 0, lat0: 80, dx: 0.25, dy: 0.25 }, 0);
    expect(fc.features.map((f) => f.properties.value).sort((a, b) => a - b)).toEqual([-5, 0, 20]);
    fc.features.forEach((f) => expect(Math.max(...f.geometry.coordinates.map(([, lat]) => lat))).toBe(84.5));
  });

  it('les línies són les de la neu i la calor', () => {
    expect(ISOTHERM_LEVELS).toEqual([-5, 0, 20]);
  });
});

describe('isothermText', () => {
  it('en °C, el valor; en °F, convertit i arrodonit', () => {
    expect(isothermText('C')).toEqual(['concat', ['to-string', ['get', 'value']], '°']);
    expect(isothermText('F')).toEqual(['concat', ['to-string', ['round', ['+', ['*', ['get', 'value'], 1.8], 32]]], '°']);
  });
});

describe('sincronia amb la capa de temperatura', () => {
  it('el mateix model i la mateixa variable que la temperatura a 850 hPa', () => {
    expect(ISOTHERM_DOMAIN).toBe(surfaceTempModelsFor(41.4, 2.2, 'mid').global.domain);
    expect(ISOTHERM_VARIABLE).toBe(TEMP_LEVEL_VARIABLE.mid);
  });
});
