import { describe, it, expect } from 'vitest';
import {
  buildIsobars,
  centreMinZoom,
  chaikin,
  chaikinIterationsForZoom,
  contourGrid,
  coverBoundsFor,
  findCentres,
  isobarCentreText,
  isMajorIsobar,
  isobarClass,
  isobarStepForZoom,
  isobarThemeFor,
  needsNewCover,
  readBoundsFor,
  smoothGrid,
  type ContourLine,
  type IsobarCollection,
  type IsobarCentreFeature,
  type IsobarLineFeature
} from './isobars';

// Graella de prova: valor = f(x, y), files de sud a nord.
const grid = (nx: number, ny: number, f: (x: number, y: number) => number) => {
  const v = new Float32Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) v[y * nx + x] = f(x, y);
  return v;
};

// Valor bilineal de la graella en un punt (x, y) en coordenades de graella.
const sample = (v: Float32Array, nx: number, x: number, y: number) => {
  const x0 = Math.min(Math.floor(x), nx - 2), y0 = Math.floor(y);
  const tx = x - x0, ty = y - y0;
  const a = v[y0 * nx + x0], b = v[y0 * nx + x0 + 1], c = v[(y0 + 1) * nx + x0 + 1], d = v[(y0 + 1) * nx + x0];
  return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * tx * ty + d * (1 - tx) * ty;
};

const linesOf = (fc: IsobarCollection) => fc.features.filter((f): f is IsobarLineFeature => f.geometry.type === 'LineString');
const centresOf = (fc: IsobarCollection) => fc.features.filter((f): f is IsobarCentreFeature => f.geometry.type === 'Point');

const pointsOf = (l: ContourLine) => Array.from({ length: l.points.length / 2 }, (_, i) => [l.points[2 * i], l.points[2 * i + 1]]);

describe('isobarStepForZoom', () => {
  it('4 hPa de lluny, 2 a partir del zoom 6 i 1 a partir del 7', () => {
    expect(isobarStepForZoom(3)).toBe(4);
    expect(isobarStepForZoom(5.99)).toBe(4);
    expect(isobarStepForZoom(6)).toBe(2);
    expect(isobarStepForZoom(6.99)).toBe(2);
    expect(isobarStepForZoom(7)).toBe(1);
    expect(isobarStepForZoom(10)).toBe(1);
  });
});

describe('isobarClass i isMajorIsobar', () => {
  it("cada línia, a l'interval més gruixut on surt", () => {
    expect([1016, 1014, 1013, 1000, 998, 987].map(isobarClass)).toEqual([4, 2, 1, 4, 2, 1]);
  });
  it('més gruixuda cada 20 hPa', () => {
    expect([1000, 1020, 1040, 980, 1016].map(isMajorIsobar)).toEqual([true, true, true, true, false]);
  });
});

describe('contourGrid', () => {
  it('un pendent pla dona una línia recta per nivell, oberta, al lloc exacte', () => {
    // valor = 1000,5 + x (de 1000,5 a 1010,5): a 1004 la línia és x = 3,5.
    const nx = 11, ny = 6;
    const v = grid(nx, ny, (x) => 1000.5 + x);
    const lines = contourGrid(v, nx, ny, 2);
    expect(lines.map((l) => l.value).sort()).toEqual([1002, 1004, 1006, 1008, 1010]);
    const l1004 = lines.find((l) => l.value === 1004)!;
    expect(l1004.closed).toBe(false);
    expect(pointsOf(l1004).every(([x]) => Math.abs(x - 3.5) < 1e-6)).toBe(true);
    // Una sola línia que travessa tota la graella de sud a nord.
    const ys = pointsOf(l1004).map(([, y]) => y);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(ny - 1);
  });

  it('una baixa dona anells tancats, i cada punt és sobre el seu nivell', () => {
    const nx = 31, ny = 31;
    const v = grid(nx, ny, (x, y) => 990 + 0.2 * ((x - 15) ** 2 + (y - 15) ** 2));
    const lines = contourGrid(v, nx, ny, 4);
    const ring = lines.filter((l) => l.value === 1008);
    expect(ring).toHaveLength(1);
    expect(ring[0].closed).toBe(true);
    const pts = pointsOf(ring[0]);
    expect(pts[0]).toEqual(pts[pts.length - 1]);
    for (const [x, y] of pts) expect(Math.abs(sample(v, nx, x, y) - 1008)).toBeLessThan(0.2);
    // Radi correcte: 0,2·r² = 18 → r ≈ 9,5.
    for (const [x, y] of pts) expect(Math.abs(Math.hypot(x - 15, y - 15) - Math.sqrt(90))).toBeLessThan(0.3);
  });

  it('les selles i els forats no trenquen res', () => {
    const nx = 3, ny = 3;
    // Sella al centre: alts a dues cantonades oposades.
    const saddle = Float32Array.from([1010, 1000, 1010, 1000, 1005, 1000, 1010, 1000, 1010]);
    expect(() => contourGrid(saddle, nx, ny, 4)).not.toThrow();
    const holes = Float32Array.from([1000, NaN, 1010, 1000, 1004, 1010, 1000, 1004, 1010]);
    const lines = contourGrid(holes, nx, ny, 4);
    for (const l of lines) expect(l.points.every((p) => Number.isFinite(p))).toBe(true);
  });

  it('les línies no es tallen entre cel·les: una sola per nivell en un camp llis', () => {
    // Cap nivell toca la vora (si no, una línia hi entraria i en sortiria en trossos, com ha de ser).
    const nx = 38, ny = 30;
    const v = grid(nx, ny, (x, y) => 1000.7 + 0.5 * x + 0.3 * Math.sin(y / 3));
    const per = new Map<number, number>();
    for (const l of contourGrid(v, nx, ny, 2)) per.set(l.value, (per.get(l.value) ?? 0) + 1);
    expect([...per.values()].every((n) => n === 1)).toBe(true);
  });
});

describe('smoothGrid', () => {
  it('un camp constant no canvia', () => {
    const v = grid(20, 20, () => 1013);
    const s = smoothGrid(v, 20, 20, 40, 0.25, 0.25);
    expect(s.every((x) => Math.abs(x - 1013) < 1e-3)).toBe(true);
  });

  it('aplana un pic aïllat sense moure la mitjana', () => {
    const nx = 41, ny = 41;
    const v = grid(nx, ny, (x, y) => (x === 20 && y === 20 ? 1030 : 1010));
    const s = smoothGrid(v, nx, ny, 45, 0.25, 0.25);
    expect(s[20 * nx + 20]).toBeLessThan(1015);
    const mean = (a: Float32Array) => a.reduce((t, x) => t + x, 0) / a.length;
    expect(Math.abs(mean(s) - mean(v))).toBeLessThan(0.01);
  });

  it('un forat continua sent un forat i no embruta els veïns', () => {
    const nx = 10, ny = 10;
    const v = grid(nx, ny, () => 1012);
    v[55] = NaN;
    const s = smoothGrid(v, nx, ny, 40, 0.25, 0.25);
    expect(Number.isNaN(s[55])).toBe(true);
    expect(Math.abs(s[54] - 1012)).toBeLessThan(1e-3);
  });

  it('sense suavitzat, una còpia igual', () => {
    const v = grid(5, 5, (x, y) => x + y);
    expect(Array.from(smoothGrid(v, 5, 5, 0, 1, 1, 0))).toEqual(Array.from(v));
  });
});

describe('chaikin', () => {
  it('una línia oberta guarda els extrems i dobla els trams', () => {
    const pts = [0, 0, 1, 0, 1, 1];
    const out = chaikin(pts, false, 1);
    expect(out.slice(0, 2)).toEqual([0, 0]);
    expect(out.slice(-2)).toEqual([1, 1]);
    expect(out.length / 2).toBe(2 + 2 * 2);
  });
  it('una línia tancada continua tancada', () => {
    const square = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0];
    const out = chaikin(square, true, 2);
    expect(out.slice(0, 2)).toEqual(out.slice(-2));
    expect(out.length / 2).toBe(4 * 4 + 1);
  });
  it('de lluny cap passada; al zoom 7, quatre', () => {
    expect(chaikinIterationsForZoom(3)).toBe(0);
    expect(chaikinIterationsForZoom(5)).toBe(2);
    expect(chaikinIterationsForZoom(7)).toBe(4);
    expect(chaikinIterationsForZoom(12)).toBe(4);
  });
});

describe('buildIsobars', () => {
  it('dona línies en longitud i latitud amb la classe i les de cada 20 hPa', () => {
    const nx = 21, ny = 11;
    const values = grid(nx, ny, (x) => 996 + x); // de 996 a 1016
    const fc = buildIsobars({ values, nx, ny, lon0: -5, lat0: 40, dx: 0.25, dy: 0.25 }, { step: 4, iterations: 0, smoothKm: 0 });
    const byValue = new Map(linesOf(fc).map((f) => [f.properties.value, f]));
    expect([...byValue.keys()].sort()).toEqual([1000, 1004, 1008, 1012, 1016]);
    const f1000 = byValue.get(1000)!;
    expect(f1000.properties).toEqual({ value: 1000, k: 4, major: true });
    // 1000 és a x = 4 → longitud -5 + 4·0,25 = -4.
    expect(f1000.geometry.coordinates.every(([lon]) => Math.abs(lon + 4) < 1e-6)).toBe(true);
    const lats = f1000.geometry.coordinates.map(([, lat]) => lat);
    expect(Math.min(...lats)).toBe(40);
    expect(Math.max(...lats)).toBe(42.5);
  });

  it.each([['nord', 80], ['sud', -87]])('al pol %s, les línies s’aturen abans de la vora del mapa (al globus hi feien una estrella)', (_pole, lat0) => {
    // Pendent d'oest a est: les línies van de sud a nord i travessen tota la graella, de 80 a 87 graus.
    const nx = 41, ny = 29;
    const values = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) values[y * nx + x] = 1000.5 + x;
    const lines = linesOf(buildIsobars({ values, nx, ny, lon0: 0, lat0, dx: 0.25, dy: 0.25 }, { step: 4, iterations: 2, smoothKm: 0 }));
    expect(lines).toHaveLength(10);
    for (const line of lines) {
      const lats = line.geometry.coordinates.map(([, lat]) => Math.abs(lat));
      expect(Math.max(...lats)).toBe(84.5);
      expect(Math.min(...lats)).toBe(80);
      // Tallades, però al seu lloc: la de 1004 hPa, a 3,5 columnes.
      expect(line.geometry.coordinates[0][0]).toBeCloseTo((line.properties.value - 1000.5) * 0.25, 4);
    }
  });

  it('amb 1 hPa surten totes les classes', () => {
    const nx = 9, ny = 4;
    const values = grid(nx, ny, (x) => 1010 + x);
    const ks = linesOf(buildIsobars({ values, nx, ny, lon0: 0, lat0: 0, dx: 1, dy: 1 }, { step: 1, iterations: 0, smoothKm: 0 })).map((f) => f.properties.k);
    expect(new Set(ks)).toEqual(new Set([1, 2, 4]));
  });
});

// Graella d'Europa a 0,25° (de -25 a 25 E i de 35 a 65 N) amb el valor que doni f(lon, lat).
const europe = (f: (lon: number, lat: number) => number) => {
  const g = { nx: 201, ny: 121, lon0: -25, lat0: 35, dx: 0.25, dy: 0.25 };
  const values = grid(g.nx, g.ny, (x, y) => f(g.lon0 + x * g.dx, g.lat0 + y * g.dy));
  return { ...g, values, smooth: smoothGrid(values, g.nx, g.ny, g.lat0, g.dx, g.dy) };
};
// Sistema gaussià centrat a (lon0, lat0) amb una amplada en km.
const blob = (lon: number, lat: number, lon0: number, lat0: number, km: number) => {
  const dxKm = (lon - lon0) * 111.2 * Math.cos((lat0 * Math.PI) / 180);
  const dyKm = (lat - lat0) * 111.2;
  return Math.exp(-(dxKm * dxKm + dyKm * dyKm) / (2 * km * km));
};

describe('findCentres', () => {
  it('troba una baixa i una alta al seu lloc, amb la pressió central', () => {
    const g = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -10, 55, 350) + 15 * blob(lon, lat, 10, 45, 450));
    const centres = findCentres(g.values, g.smooth, g);
    expect(centres.map((c) => c.kind).sort()).toEqual(['H', 'L']);
    const low = centres.find((c) => c.kind === 'L')!;
    const high = centres.find((c) => c.kind === 'H')!;
    expect(Math.abs(low.lon + 10)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(low.lat - 55)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(high.lon - 10)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(high.lat - 45)).toBeLessThanOrEqual(0.25);
    expect(low.value).toBe(992);
    expect(high.value).toBe(1027);
    expect(low.depth).toBeGreaterThan(10);
    expect(high.depth).toBeGreaterThan(8);
    // Cap punt més extrem enlloc: l'aïllament és tot el que cap a la graella (el cercle de 1.200 km ja en surt), i
    // la lletra surt fins i tot amb tot el continent a la pantalla.
    expect(low.isolationKm).toBe(870);
    expect(centreMinZoom(low.isolationKm, low.lat)).toBeLessThan(3.5);
  });

  it('la pressió central surt del camp brut: el suavitzat aplanaria una baixa petita', () => {
    const g = europe((lon, lat) => 1010 - 12 * blob(lon, lat, 0, 50, 60));
    const [low] = findCentres(g.values, g.smooth, g);
    expect(low.kind).toBe('L');
    // 998 al punt més fons; amb el 3×3, 998,6.
    expect(low.value).toBe(999);
    expect(Math.min(...g.smooth)).toBeGreaterThan(1000);
  });

  it('una borrasca gran i plana continua sent un centre quan ens hi acostem', () => {
    // 10 hPa repartits en 600 km: a 150 km del centre la pressió només ha pujat 0,3 hPa.
    const g = europe((lon, lat) => 1010 - 10 * blob(lon, lat, 0, 50, 600));
    const [low] = findCentres(g.values, g.smooth, g);
    expect(low.depth).toBeGreaterThan(5);
    expect(centreMinZoom(low.isolationKm, low.lat)).toBeLessThan(3.5);
  });

  it('damunt de muntanyes (camp brut rugós) no fa centres falsos i el valor surt del suavitzat', () => {
    // Soroll pseudoaleatori de ±5 hPa a 0,25° entre 0 i 12° E i 43 i 49° N, com la pressió reduïda als Alps.
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
    const noise = new Map<string, number>();
    const rough = (lon: number, lat: number) => {
      if (lon < 0 || lon > 12 || lat < 43 || lat > 49) return 0;
      const k = `${lon},${lat}`;
      if (!noise.has(k)) noise.set(k, 5 * rnd());
      return noise.get(k)!;
    };
    const flat = europe((lon, lat) => 1013 + rough(lon, lat));
    expect(findCentres(flat.values, flat.smooth, flat, [0, 43, 12, 49])).toEqual([]);
    // Un anticicló de debò (16 hPa en 500 km) a sobre: hi és, amb el valor del suavitzat i no el pic del soroll.
    const real = europe((lon, lat) => 1013 + 16 * blob(lon, lat, 6, 46, 500) + rough(lon, lat));
    const highs = findCentres(real.values, real.smooth, real, [0, 43, 12, 49]).filter((c) => c.kind === 'H');
    expect(highs).toHaveLength(1);
    expect(Math.abs(highs[0].lon - 6)).toBeLessThan(1);
    expect(Math.abs(highs[0].lat - 46)).toBeLessThan(1);
    expect(highs[0].value).toBeGreaterThanOrEqual(1026);
    expect(highs[0].value).toBeLessThanOrEqual(1030);
  });

  it('un pendent, un camp pla o una ondulació de dècimes no fan cap centre', () => {
    expect(findCentres(...withSmooth(europe((lon) => 1000 + lon * 0.5)))).toEqual([]);
    expect(findCentres(...withSmooth(europe(() => 1013)))).toEqual([]);
    expect(findCentres(...withSmooth(europe((lon, lat) => 1013 - 0.3 * blob(lon, lat, 0, 50, 200))))).toEqual([]);
  });

  it("l'escala mana: de dues baixes a 400 km, la menys fonda només té lletra de prop", () => {
    const g = europe((lon, lat) => 1010 - 8 * blob(lon, lat, -2.5, 50, 120) - 6 * blob(lon, lat, 3.1, 50, 120));
    const lows = findCentres(g.values, g.smooth, g).filter((c) => c.kind === 'L').sort((a, b) => a.lon - b.lon);
    expect(lows).toHaveLength(2);
    expect(centreMinZoom(lows[0].isolationKm, lows[0].lat)).toBeLessThan(3.5);
    const z = centreMinZoom(lows[1].isolationKm, lows[1].lat);
    expect(lows[1].isolationKm).toBeLessThan(400);
    expect(z).toBeGreaterThan(4);
    expect(z).toBeLessThan(6);
  });

  it('només dins la zona que es mira, i amb prou anell dins la graella', () => {
    const g = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -10, 55, 350));
    expect(findCentres(g.values, g.smooth, g, [0, 40, 20, 60])).toEqual([]);
    expect(findCentres(g.values, g.smooth, g, [-15, 50, -5, 60])).toHaveLength(1);
    // Una baixa a 1° de la vora: el primer cercle (150 km) ja no hi cap prou.
    const edge = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -24.5, 50, 350));
    expect(findCentres(edge.values, edge.smooth, edge)).toEqual([]);
    // A 3° de la vora sí que hi és, però només s'afirma l'aïllament que hi cap.
    const near = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -22, 50, 350));
    const [c] = findCentres(near.values, near.smooth, near);
    expect(c.isolationKm).toBeLessThan(400);
  });

  it('per a altres camps: només els mínims, i amb una fondària pròpia', () => {
    const both = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -10, 55, 350) + 15 * blob(lon, lat, 10, 45, 450));
    expect(findCentres(both.values, both.smooth, both, undefined, { only: 'L' }).map((c) => c.kind)).toEqual(['L']);
    expect(findCentres(both.values, both.smooth, both, undefined, { only: 'H' }).map((c) => c.kind)).toEqual(['H']);
    // Una baixa fonda i una d'1,5 unitats, lluny l'una de l'altra: amb 2 unitats de fondària, la petita queda fora.
    const g = europe((lon, lat) => 1012 - 20 * blob(lon, lat, -12, 52, 350) - 1.5 * blob(lon, lat, 15, 45, 250));
    expect(findCentres(g.values, g.smooth, g, undefined, { only: 'L' })).toHaveLength(2);
    const deep = findCentres(g.values, g.smooth, g, undefined, { only: 'L', minDepth: 2 });
    expect(deep).toHaveLength(1);
    expect(Math.abs(deep[0].lon + 12)).toBeLessThanOrEqual(0.25);
  });
});

function withSmooth(g: ReturnType<typeof europe>) {
  return [g.values, g.smooth, g] as const;
}

describe('centres al GeoJSON i estil', () => {
  it('buildIsobars hi afegeix els centres com a punts només si se li demana', () => {
    const nx = 201, ny = 121;
    const values = grid(nx, ny, (x, y) => 1012 - 20 * blob(-25 + x * 0.25, 35 + y * 0.25, -10, 55, 350));
    const g = { values, nx, ny, lon0: -25, lat0: 35, dx: 0.25, dy: 0.25 };
    expect(centresOf(buildIsobars(g, { step: 4, iterations: 0 }))).toEqual([]);
    const [low] = centresOf(buildIsobars(g, { step: 4, iterations: 0, centres: true }));
    expect(low.properties).toMatchObject({ kind: 'L', value: 992 });
    expect(low.properties.minzoom).toBeLessThan(3.5);
    expect(low.geometry.coordinates).toEqual([-10, 55]);
  });

  it('el zoom mínim: 140 px de pantalla per a l’aïllament del centre', () => {
    expect(centreMinZoom(1200, 50)).toBe(0);
    // A 41,7° N, 150 km són 140 px al zoom ~5,8; 300 km, un zoom abans.
    expect(centreMinZoom(150, 41.7)).toBeCloseTo(5.77, 1);
    expect(centreMinZoom(300, 41.7)).toBeCloseTo(4.77, 1);
  });

  it('la lletra és la de l’idioma i cada zoom demana un quart de l’interval de fondària', () => {
    const text = JSON.stringify(isobarCentreText('H', 'L'));
    expect(text).toContain('["match",["get","kind"],"H","H","L"]');
    expect(text).toContain('["<=",["get","minzoom"],5.5],[">=",["get","depth"],1]');
    expect(text).toContain('["<=",["get","minzoom"],6.5],[">=",["get","depth"],0.5]');
    expect(text).toContain('["<=",["get","minzoom"],7.5],[">=",["get","depth"],0.5]');
  });
});

describe('zona de lectura', () => {
  it('la coberta és la vista amb marge i la llegida hi suma el marge del suavitzat', () => {
    expect(coverBoundsFor([0, 40, 10, 50])).toEqual([-3, 37, 13, 53]);
    expect(readBoundsFor([-3, 37, 13, 53])).toEqual([-5, 35, 15, 55]);
  });
  it('els pols tallen, i la línia de canvi de data no: la zona continua més enllà dels 180°', () => {
    expect(coverBoundsFor([170, 80, 200, 89])).toEqual([161, 77.3, 209, 85]);
    expect(readBoundsFor([161, 77.3, 209, 85])).toEqual([159, 75.3, 211, 87]);
    expect(coverBoundsFor([-190, 0, -170, 10])).toEqual([-196, -3, -164, 13]);
  });
  it('mai més d’una volta: si amb els marges ja hi arriba, el món sencer', () => {
    expect(coverBoundsFor([-400, -60, 300, 70])).toEqual([-180, -85, 180, 85]);
    expect(coverBoundsFor([-60, 0, 170, 10])).toEqual([-180, -3, 180, 13]);
    expect(readBoundsFor([-180, -85, 180, 85])).toEqual([-180, -87, 180, 87]);
  });
  it('en passar els 180° el mapa compta des de l’altre costat, i no cal tornar a llegir', () => {
    const cover = coverBoundsFor([170, -20, 188, -10]);
    expect(needsNewCover(cover, [172, -20, 190, -10])).toBe(false);
    expect(needsNewCover(cover, [-188, -20, -170, -10])).toBe(false);
    expect(needsNewCover(cover, [-178, -20, -160, -10])).toBe(true);
    // Amb el món sencer llegit, qualsevol longitud hi és.
    expect(needsNewCover([-180, -85, 180, 85], [100, -60, 250, 60])).toBe(false);
  });
  it('es torna a llegir si la vista en surt o si ens hi hem acostat dos zooms', () => {
    const cover = coverBoundsFor([0, 40, 10, 50]);
    expect(needsNewCover(null, [0, 40, 10, 50])).toBe(true);
    expect(needsNewCover(cover, [1, 41, 11, 51])).toBe(false);
    expect(needsNewCover(cover, [5, 41, 15, 51])).toBe(true);
    expect(needsNewCover(cover, [4, 44, 6, 46])).toBe(true);
    expect(needsNewCover(cover, [2, 42, 8, 48])).toBe(false);
  });
});

describe('isobarThemeFor', () => {
  it('línia fosca només sobre el clar i el relleu, i blanca damunt de les Masses d’aire', () => {
    expect(isobarThemeFor('dark', { airmass: false })).toBe('light');
    expect(isobarThemeFor('sat_optic', { airmass: false })).toBe('light');
    expect(isobarThemeFor('black_marble', { airmass: false })).toBe('light');
    expect(isobarThemeFor('light', { airmass: false })).toBe('dark');
    expect(isobarThemeFor('relief', { airmass: false })).toBe('dark');
    expect(isobarThemeFor('light', { airmass: true })).toBe('light');
  });
});
