import { describe, it, expect } from 'vitest';
import { buildColdCores, coldCoreText, COLD_CORE_DOMAIN, COLD_CORE_MIN_DEPTH, COLD_CORE_MIN_LAT, COLD_CORE_VARIABLE } from './coldCores';
import { surfaceTempModelsFor, TEMP_LEVEL_VARIABLE } from './surfaceTemperature';
import type { IsobarGrid } from './isobars';

// Temperatura a 500 hPa de prova (°C) sobre Europa a 0,25°, de 25° O a 25° E i de 35° a 65° N, files de sud a nord.
const europe = (f: (lon: number, lat: number) => number): IsobarGrid => {
  const g = { nx: 201, ny: 121, lon0: -25, lat0: 35, dx: 0.25, dy: 0.25 };
  const values = new Float32Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) values[y * g.nx + x] = f(g.lon0 + x * g.dx, g.lat0 + y * g.dy);
  return { ...g, values };
};
// Nucli gaussià centrat a (lon0, lat0) amb una amplada en km.
const blob = (lon: number, lat: number, lon0: number, lat0: number, km: number) => {
  const dxKm = (lon - lon0) * 111.2 * Math.cos((lat0 * Math.PI) / 180);
  const dyKm = (lat - lat0) * 111.2;
  return Math.exp(-(dxKm * dxKm + dyKm * dyKm) / (2 * km * km));
};
// Fons d'hivern: -18 °C a 45° N i més fred cap al nord.
const winter = (lat: number) => -18 - 0.4 * (lat - 45);

describe('buildColdCores', () => {
  it('un embossament tancat surt al seu lloc, amb la temperatura més freda', () => {
    const g = europe((lon, lat) => winter(lat) - 12 * blob(lon, lat, 2, 46, 400));
    const coldest = Math.min(...g.values);
    const { features } = buildColdCores(g);
    expect(features).toHaveLength(1);
    const [core] = features;
    // El fons es refreda cap al nord: el nucli queda una mica al nord del centre del clot.
    expect(Math.abs(core.geometry.coordinates[0] - 2)).toBeLessThanOrEqual(0.25);
    expect(core.geometry.coordinates[1]).toBeGreaterThanOrEqual(46);
    expect(core.geometry.coordinates[1]).toBeLessThan(47);
    expect(Math.abs(core.properties.value - coldest)).toBeLessThan(1);
    expect(Number.isInteger(core.properties.value)).toBe(true);
    expect(core.properties.depth).toBeGreaterThan(5);
    // Un embossament gran es veu ja al zoom 4, el de l'obertura del radar amb la temperatura a 500 hPa.
    expect(core.properties.minzoom).toBeLessThan(4);
  });

  it("una llengua d'aire fred oberta cap al nord, un pendent o un clot d'un grau no són embossaments", () => {
    const lane = (lon: number) => Math.exp(-(((lon - 2) * 78) ** 2) / (2 * 300 * 300));
    expect(buildColdCores(europe((lon, lat) => winter(lat) - 8 * lane(lon))).features).toEqual([]);
    expect(buildColdCores(europe((_lon, lat) => winter(lat))).features).toEqual([]);
    expect(buildColdCores(europe((lon, lat) => -20 - 1.2 * blob(lon, lat, 2, 46, 300))).features).toEqual([]);
    expect(COLD_CORE_MIN_DEPTH).toBe(1.5);
  });

  it('un nucli feble però tancat, com el de França del 20-12-2026 (1,7 °C), sí que hi surt', () => {
    const { features } = buildColdCores(europe((lon, lat) => -27 - 2.2 * blob(lon, lat, 2, 46, 450)));
    expect(features).toHaveLength(1);
    expect(features[0].properties.value).toBe(-29);
  });

  it('als tròpics no: allà la temperatura a 500 hPa gairebé no canvia', () => {
    // La mateixa graella, desplaçada 30° cap al sud: de 5° a 35° N.
    const south = (f: (lon: number, lat: number) => number) => {
      const g = europe((lon, lat) => f(lon, lat - 30));
      return { ...g, lat0: g.lat0 - 30 };
    };
    expect(COLD_CORE_MIN_LAT).toBe(25);
    expect(buildColdCores(south((lon, lat) => -8 - 3 * blob(lon, lat, -2, 19, 400))).features).toEqual([]);
    // Una DANA a les Canàries (28° N), sí.
    expect(buildColdCores(south((lon, lat) => -12 - 6 * blob(lon, lat, -16, 28, 400))).features).toHaveLength(1);
  });

  it("una bombolla d'aire càlid no fa cap número", () => {
    expect(buildColdCores(europe((lon, lat) => winter(lat) + 10 * blob(lon, lat, 2, 46, 400))).features).toEqual([]);
  });

  it('dos embossaments: tots dos, cadascun amb el seu valor', () => {
    const g = europe((lon, lat) => -18 - 12 * blob(lon, lat, -12, 52, 350) - 7 * blob(lon, lat, 14, 42, 300));
    const values = buildColdCores(g).features.map((f) => f.properties.value).sort((a, b) => a - b);
    expect(values).toEqual([-30, -25]);
  });

  it('només els de dins de la zona que es mira', () => {
    const g = europe((lon, lat) => -18 - 12 * blob(lon, lat, -12, 52, 350));
    expect(buildColdCores(g, [0, 40, 20, 60]).features).toEqual([]);
    expect(buildColdCores(g, [-20, 45, -5, 60]).features).toHaveLength(1);
  });
});

describe('coldCoreText', () => {
  it('«-31°» en graus Celsius, i convertit a Fahrenheit amb la unitat de l\'app', () => {
    const c = JSON.stringify(coldCoreText('C'));
    expect(c).toContain('["concat",["to-string",["get","value"]],"°"]');
    const f = JSON.stringify(coldCoreText('F'));
    expect(f).toContain('["round",["+",["*",["get","value"],1.8],32]]');
  });

  it('cada zoom només mostra els nuclis que hi dominen prou pantalla', () => {
    const expr = coldCoreText('C') as unknown[];
    expect(expr.slice(0, 2)).toEqual(['step', ['zoom']]);
    // A cada graó, el mig del seu tram: del 4 al 5, els de minzoom ≤ 4,5.
    const at4 = expr[expr.indexOf(4) + 1] as unknown[];
    expect(at4[1]).toEqual(['<=', ['get', 'minzoom'], 4.5]);
  });
});

describe('dades', () => {
  it('el mateix model i variable que la temperatura a 500 hPa', () => {
    expect(COLD_CORE_DOMAIN).toBe(surfaceTempModelsFor(41.4, 2.2, 'upper').global.domain);
    expect(COLD_CORE_VARIABLE).toBe(TEMP_LEVEL_VARIABLE.upper);
  });
});
