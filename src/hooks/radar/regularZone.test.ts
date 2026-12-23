import { describe, it, expect, vi } from 'vitest';
import { readRegularZone, wrappedColumns, type RegularGrid } from './regularZone';
import { coverBoundsFor } from '../../utils/isobars';
import { sampleSpeed } from '../../utils/windField';

const GLOBAL: RegularGrid = { type: 'regular', nx: 1440, ny: 721, latMin: -90, lonMin: -180, dx: 0.25, dy: 0.25 };
const EUROPE: RegularGrid = { type: 'regular', nx: 741, ny: 521, latMin: 20, lonMin: -32, dx: 0.1, dy: 0.1 };

// Lector de mentida: cada cel·la val el cosinus de la seva longitud (continu als 180°), i la direcció, la longitud.
const lonOf = (grid: RegularGrid, col: number) => grid.lonMin + col * grid.dx;
const valueAt = (lon: number) => Math.cos((lon * Math.PI) / 180);
function setup(grid: RegularGrid, withDirections = false) {
  const readVariable = vi.fn(async (_url: string, _variable: string, [rows, cols]: { start: number; end: number }[], _signal?: AbortSignal) => {
    const nx = cols.end - cols.start;
    const ny = rows.end - rows.start;
    const cell = (f: (col: number) => number) => Float32Array.from({ length: nx * ny }, (_, i) => f(cols.start + (i % nx)));
    return { values: cell((c) => valueAt(lonOf(grid, c))), directions: withDirections ? cell((c) => lonOf(grid, c)) : undefined };
  });
  // Com getRanges de la biblioteca per a una graella regular: retalla a la graella, amb una cel·la de marge.
  const getRanges = (g: RegularGrid, [w, s, e, n]: number[]) => [
    { start: Math.max(0, Math.floor((s - g.latMin) / g.dy) - 1), end: Math.min(g.ny, Math.ceil((n - g.latMin) / g.dy) + 1) },
    { start: Math.max(0, Math.floor((w - g.lonMin) / g.dx) - 1), end: Math.min(g.nx, Math.ceil((e - g.lonMin) / g.dx) + 1) }
  ];
  const read = (bounds: [number, number, number, number], signal?: AbortSignal) =>
    readRegularZone({ getRanges } as never, { readVariable } as never, grid, 'u', 'v', bounds, signal);
  return { read, readVariable };
}
const columnsRead = (readVariable: ReturnType<typeof setup>['readVariable']) => readVariable.mock.calls.map(([, , r]) => [r[1].start, r[1].end]);

describe('zona que creua la línia de canvi de data', () => {
  it('Fiji: llegeix les dues puntes del fitxer i les cus en una graella que passa dels 180°', async () => {
    const { read, readVariable } = setup(GLOBAL, true);
    const zone = await read([170, -20, 190, -15]);
    // De 169,75° a 179,75°, i de -180° a -170°.
    expect(columnsRead(readVariable)).toEqual([[1399, 1440], [0, 41]]);
    expect(zone.lon0).toBe(169.75);
    expect(zone.nx).toBe(82);
    expect(zone.values).toHaveLength(zone.nx * zone.ny);
    for (const y of [0, zone.ny - 1]) {
      for (let x = 0; x < zone.nx; x++) expect(zone.values[y * zone.nx + x]).toBeCloseTo(valueAt(zone.lon0 + x * 0.25), 5);
    }
    // La direcció també es cus: a banda i banda de la línia, 179,75 i -180.
    expect([zone.directions![40], zone.directions![41]]).toEqual([179.75, -180]);
  });

  it("igual si el mapa compta des de l'altre costat (de -190 a -170)", async () => {
    const { read, readVariable } = setup(GLOBAL);
    const zone = await read([-190, -20, -170, -15]);
    expect(columnsRead(readVariable)).toEqual([[1399, 1440], [0, 41]]);
    expect(zone.lon0).toBe(-190.25);
    expect(zone.directions).toBeUndefined();
  });

  it('en un punt de cada costat i a la línia mateixa hi ha valor; fora de la zona, no', async () => {
    const { values, ...geometry } = await setup(GLOBAL).read([170, -20, 190, -15]);
    const grid = { ...geometry, speed: values };
    for (const lon of [170.1, 179.9, 180, -180, -179.9, -170.1, 189.9]) expect(sampleSpeed(grid, lon, -18)).toBeCloseTo(valueAt(lon), 3);
    expect(sampleSpeed(grid, 160, -18)).toBeNaN();
    expect(sampleSpeed(grid, -160, -18)).toBeNaN();
  });

  it('el món sencer: una sola lectura, i sense ratlla buida entre 179,75° i 180°', async () => {
    const { read, readVariable } = setup(GLOBAL);
    const { values, ...geometry } = await read([-180, -60, 180, 60]);
    expect(columnsRead(readVariable)).toEqual([[0, 1440]]);
    expect([geometry.lon0, geometry.nx]).toEqual([-180, 1441]);
    const grid = { ...geometry, speed: values };
    for (const lon of [-180, 0, 179.8, 179.99]) expect(sampleSpeed(grid, lon, 0)).toBeCloseTo(valueAt(lon), 3);
  });
});

describe('zona que no la creua', () => {
  it('Barcelona: una lectura, tal com la dona la biblioteca, sense copiar-la', async () => {
    const { read, readVariable } = setup(GLOBAL);
    const signal = new AbortController().signal;
    const zone = await read([-3, 37, 8, 46], signal);
    expect(columnsRead(readVariable)).toEqual([[707, 753]]);
    expect(readVariable.mock.calls[0][3]).toBe(signal);
    expect([zone.lon0, zone.lat0, zone.nx, zone.ny]).toEqual([-3.25, 36.75, 46, 38]);
    expect(zone.values).toBe((await readVariable.mock.results[0].value).values);
  });

  it('un model regional no dona la volta: es queda dins del seu domini', async () => {
    expect(wrappedColumns(EUROPE, -60, 20)).toBeNull();
    const { read, readVariable } = setup(EUROPE);
    await read([-60, 40, 0, 50]);
    expect(columnsRead(readVariable)).toEqual([[0, 321]]);
  });
});

it('una lectura de mida inesperada, error', async () => {
  const { read, readVariable } = setup(GLOBAL);
  readVariable.mockResolvedValueOnce({ values: new Float32Array(3), directions: undefined });
  await expect(read([170, -20, 190, -15])).rejects.toThrow('mida inesperada');
});

it('de la vista de Suva a la zona llegida, sense tall', async () => {
  // Límits reals del mapa a Suva, amb el jet (zoom 3).
  const cover = coverBoundsFor([117.4, -34.5, 239.5, 9.6]);
  const zone = await setup(GLOBAL).read(cover);
  expect(zone.lon0).toBeLessThanOrEqual(cover[0]);
  expect(zone.lon0 + (zone.nx - 1) * zone.dx).toBeGreaterThanOrEqual(cover[2]);
});
