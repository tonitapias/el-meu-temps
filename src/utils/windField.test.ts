import { describe, it, expect, vi } from 'vitest';
import {
  JET_LEGEND, JET_STOPS, jetLegendGradient, paletteForMode, windLut,
  cellPxAt, componentsFromSpeedDir, fieldCellFor, nearestValidWithin, particleCountFor, pickWindTier, renderWindTile, resolveTierForTime,
  lastThreeHourlySec, sampleSpeed, sampleWind, windRgb, windTierZoom, windTimelineSteps, windViewOverlays, wrapLon, type SpeedGrid, type WindGrid, type WindTier
} from './windField';
import type { Overlays } from './radarPhysics';

const grid = (u: number[], v: number[], nx: number, ny: number): WindGrid => ({
  u: Float32Array.from(u),
  v: Float32Array.from(v),
  nx,
  ny,
  lon0: 0,
  lat0: 40,
  dx: 1,
  dy: 1
});

describe('componentsFromSpeedDir', () => {
  it('vent del sud-oest (225°) bufa cap al nord-est: u i v positives i iguals', () => {
    const { u, v } = componentsFromSpeedDir([10], [225]);
    expect(u[0]).toBeCloseTo(7.071, 3);
    expect(v[0]).toBeCloseTo(7.071, 3);
  });

  it('vent del nord (0°) bufa cap al sud; de l\'est (90°), cap a l\'oest', () => {
    const north = componentsFromSpeedDir([5], [0]);
    expect(north.u[0]).toBeCloseTo(0, 6);
    expect(north.v[0]).toBeCloseTo(-5, 6);
    const east = componentsFromSpeedDir([5], [90]);
    expect(east.u[0]).toBeCloseTo(-5, 6);
    expect(east.v[0]).toBeCloseTo(0, 6);
  });
});

describe('sampleWind', () => {
  it('interpola entre les quatre cel·les i torna false fora de la graella', () => {
    const g = grid([0, 2, 0, 2], [0, 0, 4, 4], 2, 2);
    const out = new Float32Array(2);
    expect(sampleWind(g, 0.5, 40.5, out)).toBe(true);
    expect(out[0]).toBeCloseTo(1, 6);
    expect(out[1]).toBeCloseTo(2, 6);
    expect(sampleWind(g, -0.1, 40.5, out)).toBe(false);
    expect(sampleWind(g, 0.5, 41.1, out)).toBe(false);
  });

  it('sense dada (NaN) en una de les quatre, false', () => {
    const g = grid([0, NaN, 0, 2], [0, 0, 4, 4], 2, 2);
    expect(sampleWind(g, 0.5, 40.5, new Float32Array(2))).toBe(false);
  });

  it('accepta longituds de més enllà de ±180 (el mapa en dona quan es dona la volta)', () => {
    const g = grid([1, 1, 1, 1], [0, 0, 0, 0], 2, 2);
    expect(wrapLon(360.5)).toBeCloseTo(0.5, 6);
    expect(sampleWind(g, 360.5, 40.5, new Float32Array(2))).toBe(true);
  });

  it('en una graella que creua els 180° (de 179 a 181), llegeix els dos costats', () => {
    const g: WindGrid = { ...grid([0, 2, 4, 0, 2, 4], [0, 0, 0, 0, 0, 0], 3, 2), lon0: 179 };
    const out = new Float32Array(2);
    for (const [lon, u] of [[179.5, 1], [180, 2], [-180, 2], [-179.5, 3], [180.5, 3]]) {
      expect(sampleWind(g, lon, 40.5, out)).toBe(true);
      expect(out[0]).toBeCloseTo(u, 5);
    }
    expect(sampleWind(g, 178.9, 40.5, out)).toBe(false);
    expect(sampleWind(g, -178.9, 40.5, out)).toBe(false);
  });
});

describe('colors i partícules', () => {
  it('els colors canvien a les fronteres de Beaufort: calma fosca, temporal vermell', () => {
    expect(windRgb(0)).toEqual([0x1e, 0x25, 0x40]);
    expect(windRgb(87)).toEqual([0xe8, 0x38, 0x4f]);
    expect(windRgb(500)).toEqual([0xf3, 0xd4, 0xf7]);
  });

  it('més partícules en pantalles grans, amb sostre i terra', () => {
    expect(particleCountFor(100, 100)).toBe(400);
    expect(particleCountFor(390, 844)).toBeGreaterThan(1000);
    expect(particleCountFor(3840, 2160)).toBe(4500);
  });
});

describe('pickWindTier: el model més fi que valgui la pena a aquest zoom', () => {
  const AROME_AREA = [-12, 37.5, 16, 55.4] as const;
  const tiers: WindTier[] = [
    { domain: 'arome_hd', label: 'AROME HD', cellDeg: 0.01, area: [...AROME_AREA] },
    { domain: 'arome_25', label: 'AROME', cellDeg: 0.025, area: [...AROME_AREA] },
    { domain: 'arpege', label: 'ARPEGE', cellDeg: 0.1, area: [-32, 20, 42, 72] },
    { domain: 'ecmwf', label: 'ECMWF', cellDeg: 0.25, area: null }
  ];
  const bcn = (half: number): [number, number, number, number] => [2.17 - half, 41.39 - half, 2.17 + half, 41.39 + half];

  it('una cel·la de 0,01° fa 3 px a partir del zoom 7,7', () => {
    expect(cellPxAt(0.01, 7.7)).toBeCloseTo(3, 1);
    expect(cellPxAt(0.25, 3.1)).toBeGreaterThan(3);
  });

  it('de molt a prop, l\'HD; a la vista inicial del radar (zoom 7), el de 2,5 km; a escala regional, l\'ARPEGE', () => {
    expect(pickWindTier(tiers, bcn(0.3), 9).domain).toBe('arome_hd');
    expect(pickWindTier(tiers, bcn(1.5), 7).domain).toBe('arome_25');
    expect(pickWindTier(tiers, bcn(5), 5.5).domain).toBe('arpege');
    expect(pickWindTier(tiers, bcn(20), 3).domain).toBe('ecmwf');
  });

  it('un model que no cobreix tota la vista es salta, encara que el zoom hi vagi bé', () => {
    // Sevilla: fora de l'AROME (sud de 37,5°), dins de l'ARPEGE.
    expect(pickWindTier(tiers, [-6.5, 36.9, -5.5, 37.9], 9).domain).toBe('arpege');
    // Buenos Aires: només el global.
    expect(pickWindTier(tiers, [-59, -35, -58, -34], 9).domain).toBe('ecmwf');
  });

  it('si cap no hi encaixa, l\'últim (el global)', () => {
    expect(pickWindTier(tiers, bcn(0.3), 1).domain).toBe('ecmwf');
  });

  it('amb el mapa inclinat (relleu 3D, 60°), un zoom menys: al zoom 8, el de 2,5 km i no l\'HD fins a l\'horitzó', () => {
    expect(windTierZoom(8, 0)).toBe(8);
    expect(windTierZoom(8, 60)).toBe(7);
    expect(pickWindTier(tiers, bcn(0.3), windTierZoom(8, 0)).domain).toBe('arome_hd');
    expect(pickWindTier(tiers, bcn(0.3), windTierZoom(8, 60)).domain).toBe('arome_25');
  });
});

describe('fieldCellFor', () => {
  it('8 px al mòbil; més separats en pantalles grans, fins a uns 7.000 punts', () => {
    expect(fieldCellFor(390, 700)).toBe(8);
    const cell = fieldCellFor(1440, 900);
    expect(cell).toBeGreaterThan(8);
    expect(Math.ceil(1440 / cell) * Math.ceil(900 / cell)).toBeLessThanOrEqual(7500);
  });
});

describe('windViewOverlays', () => {
  it('treu el que quedaria sota el vent (pluja, llamps, núvols, masses d\'aire, foto NASA, nit, focs) i deixa isobares, noms i relleu', () => {
    const all = {
      precip: true, satIR: true, hdGoes: true, hdMeteosat: true, hdHimawari: true, night: true, labels: true, nasaReal: true,
      nasaFires: true, terrain3D: true, lightning: true, hdColour: true, airmass: true, airmassSurface: true,
      temperatureUpper: true, isobars: true, isobarsUpper: true
    } as Overlays;
    const wind = windViewOverlays(all);
    expect(wind).toMatchObject({ precip: false, lightning: false, satIR: false, hdGoes: false, hdMeteosat: false, hdHimawari: false, airmass: false, nasaReal: false, night: false, nasaFires: false });
    expect(wind).toMatchObject({ labels: true, terrain3D: true, isobars: true, isobarsUpper: true });
    expect(all.precip).toBe(true);
  });
});

describe('windTimelineSteps: la barra de previsió', () => {
  const H = 3600;
  const at = (iso: string) => Date.parse(iso) / 1000;

  it('comença a l\'hora en punt més propera; d\'hora en hora dos dies i després de 3 en 3 h (hores UTC de l\'ECMWF)', () => {
    const steps = windTimelineSteps(at('2026-12-19T14:20:00Z'), at('2026-12-25T06:00:00Z'));
    expect(steps[0]).toBe(at('2026-12-19T14:00:00Z'));
    expect(steps[1] - steps[0]).toBe(H);
    expect(steps[48]).toBe(at('2026-12-21T14:00:00Z'));
    expect(steps[49]).toBe(at('2026-12-21T15:00:00Z'));
    expect(steps[50] - steps[49]).toBe(3 * H);
    expect(steps.slice(49).every((s) => s % (3 * H) === 0)).toBe(true);
    expect(steps[steps.length - 1]).toBe(at('2026-12-25T06:00:00Z'));
  });

  it('a les 14:40, la primera és les 15:00; sense hores del model, només aquesta', () => {
    expect(windTimelineSteps(at('2026-12-19T14:40:00Z'), at('2026-12-25T06:00:00Z'))[0]).toBe(at('2026-12-19T15:00:00Z'));
    expect(windTimelineSteps(at('2026-12-19T14:40:00Z'), at('2026-12-19T14:40:00Z'))).toEqual([at('2026-12-19T15:00:00Z')]);
  });
});

describe('lastThreeHourlySec: fins on arriba la barra', () => {
  const times = (hours: number[]) => hours.map((h) => new Date(Date.UTC(2026, 11, 22, 12) + h * 3600e3).toISOString().slice(0, 16) + 'Z');
  const threeHourly = Array.from({ length: 49 }, (_, k) => k * 3);

  // Passada de les 12 UTC del 22-12-2026: de 3 en 3 h fins a 144 h i de 6 en 6 h fins a 360.
  it('les passades llargues, només fins on van de 3 en 3 h', () => {
    const long = times([...threeHourly, ...Array.from({ length: 36 }, (_, k) => 150 + k * 6)]);
    expect(lastThreeHourlySec(long)).toBe(Date.UTC(2026, 11, 28, 12) / 1000);
  });

  it('les curtes, senceres; sense hores, null', () => {
    expect(lastThreeHourlySec(times(threeHourly))).toBe(Date.UTC(2026, 11, 28, 12) / 1000);
    expect(lastThreeHourlySec([])).toBeNull();
  });
});

describe('resolveTierForTime: cada hora de la barra, del model més fi que la tingui', () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  const hours = (from: string, to: string, stepH: number) => {
    const out: string[] = [];
    for (let t = Date.parse(from); t <= Date.parse(to); t += stepH * 3600e3) out.push(new Date(t).toISOString().slice(0, 16) + 'Z');
    return out;
  };
  const META: Record<string, { valid_times: string[] }> = {
    arome_25: { valid_times: hours('2026-12-19T09:00Z', '2026-12-21T12:00Z', 1) },
    arpege: { valid_times: hours('2026-12-19T06:00Z', '2026-12-23T12:00Z', 1) },
    ecmwf: { valid_times: hours('2026-12-19T06:00Z', '2026-12-25T06:00Z', 3) }
  };
  const tiers: WindTier[] = [
    { domain: 'arome_25', label: 'AROME', cellDeg: 0.025, area: [-12, 37.5, 16, 55.4] },
    { domain: 'arpege', label: 'ARPEGE', cellDeg: 0.1, area: [-32, 20, 42, 72] },
    { domain: 'ecmwf', label: 'ECMWF', cellDeg: 0.25, area: null }
  ];
  const load = async (d: string) => META[d];
  const bcn: [number, number, number, number] = [1, 40.5, 3.5, 42.5];

  it('l\'AROME fins on arriba; després l\'ARPEGE i, més enllà, l\'ECMWF a l\'hora de 3 en 3 més propera', async () => {
    expect((await resolveTierForTime(tiers, 0, bcn, at('2026-12-20T10:00:00Z'), load))?.tier.label).toBe('AROME');
    expect((await resolveTierForTime(tiers, 0, bcn, at('2026-12-22T10:00:00Z'), load))?.tier.label).toBe('ARPEGE');
    const far = await resolveTierForTime(tiers, 0, bcn, at('2026-12-24T10:00:00Z'), load);
    expect(far?.tier.label).toBe('ECMWF');
    expect(far?.valid).toBe('2026-12-24T09:00Z');
  });

  it('comença pel model del zoom, salta els que no cobreixen la vista i els que no responen', async () => {
    expect((await resolveTierForTime(tiers, 1, bcn, at('2026-12-20T10:00:00Z'), load))?.tier.label).toBe('ARPEGE');
    expect((await resolveTierForTime(tiers, 0, [-59, -35, -58, -34], at('2026-12-20T10:00:00Z'), load))?.tier.label).toBe('ECMWF');
    const failing = async (d: string) => { if (d === 'arome_25') throw new Error('503'); return META[d]; };
    expect((await resolveTierForTime(tiers, 0, bcn, at('2026-12-20T10:00:00Z'), failing))?.tier.label).toBe('ARPEGE');
  });

  it('cap model amb aquesta hora: null', async () => {
    expect(await resolveTierForTime(tiers, 0, bcn, at('2027-01-10T00:00:00Z'), load)).toBeNull();
    expect(nearestValidWithin(['2026-12-19T09:00Z'], at('2026-12-19T10:00:00Z'), 1800)).toBeNull();
    expect(nearestValidWithin(['2026-12-19T09:00Z'], at('2026-12-19T09:20:00Z'), 1800)).toBe('2026-12-19T09:00Z');
  });
});

describe('ratxes: una velocitat per cel·la, amb la mateixa escala de colors que el vent', () => {
  const gusts: SpeedGrid = { speed: Float32Array.from([10, 20, 30, 40]), nx: 2, ny: 2, lon0: 0, lat0: 40, dx: 1, dy: 1 };

  it('sampleSpeed interpola entre les quatre cel·les; fora de la graella o sense dada, NaN', () => {
    expect(sampleSpeed(gusts, 0, 40)).toBeCloseTo(10);
    expect(sampleSpeed(gusts, 0.5, 40.5)).toBeCloseTo(25);
    expect(sampleSpeed(gusts, 1.5, 40.5)).toBeNaN();
    expect(sampleSpeed({ ...gusts, speed: Float32Array.from([10, NaN, 30, 40]) }, 0.5, 40.5)).toBeNaN();
  });

  it('una ratxa i un vent de la mateixa velocitat fan el mateix color', () => {
    // Aquests tests corren sense navegador: n'hi ha prou amb les dades de la imatge.
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    // 20 m/s arreu: com a ratxa, i com a vent de l'oest (u = 20).
    const flat = (n: number) => new Float32Array(4 * 4).fill(n);
    const asGusts: SpeedGrid = { speed: flat(20), nx: 4, ny: 4, lon0: -10, lat0: 35, dx: 10, dy: 10 };
    const asWind: WindGrid = { u: flat(20), v: flat(0), nx: 4, ny: 4, lon0: -10, lat0: 35, dx: 10, dy: 10 };
    const a = renderWindTile(asGusts, 2, 2, 1, 8);
    const b = renderWindTile(asWind, 2, 2, 1, 8);
    expect(a).not.toBeNull();
    expect(Array.from(a!.data.slice(0, 64))).toEqual(Array.from(b!.data.slice(0, 64)));
    expect(Array.from(a!.data.slice(0, 3))).toEqual(windRgb(72));
    vi.unstubAllGlobals();
  });
});

describe('resolveTierForTime amb una variable: els models que no la tenen es salten', () => {
  it('un HD sense ratxes passa al següent; sense la llista de variables, es prova igualment', async () => {
    const valid = ['2026-12-19T10:00Z'];
    const tiers: WindTier[] = [
      { domain: 'hd', label: 'HD', cellDeg: 0.01, area: [0, 40, 4, 44] },
      { domain: 'arpege', label: 'ARPEGE', cellDeg: 0.1, area: [-32, 20, 42, 72] },
      { domain: 'gfs', label: 'GFS', cellDeg: 0.25, area: null }
    ];
    const metas: Record<string, { valid_times: string[]; variables?: string[] }> = {
      hd: { valid_times: valid, variables: ['wind_u_component_10m', 'wind_v_component_10m'] },
      arpege: { valid_times: valid, variables: ['wind_gusts_10m', 'wind_u_component_10m'] },
      gfs: { valid_times: valid }
    };
    const at = Date.parse('2026-12-19T10:00:00Z') / 1000;
    const view: [number, number, number, number] = [1, 41, 2, 42];
    const load = async (d: string) => metas[d];
    expect((await resolveTierForTime(tiers, 0, view, at, load, 'wind_gusts_10m'))?.tier.label).toBe('ARPEGE');
    expect((await resolveTierForTime(tiers, 0, view, at, load, 'wind_u_component_10m'))?.tier.label).toBe('HD');
    const noLists = async (d: string) => ({ valid_times: metas[d].valid_times });
    expect((await resolveTierForTime(tiers, 0, view, at, noLists, 'wind_gusts_10m'))?.tier.label).toBe('HD');
  });
});

describe('corrent en jet: la seva paleta, de 100 km/h en amunt', () => {
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

  it('fosc per sota de 100 km/h; blau a 100, groc a 200, vermell a 250 i rosa pàl·lid de 350 en amunt', () => {
    expect(windRgb(0, JET_STOPS)).toEqual(hex('#1e2540'));
    expect(windRgb(100, JET_STOPS)).toEqual(hex('#1d4fbf'));
    expect(windRgb(200, JET_STOPS)).toEqual(hex('#f2c12e'));
    expect(windRgb(250, JET_STOPS)).toEqual(hex('#e8384f'));
    expect(windRgb(420, JET_STOPS)).toEqual(hex('#f3d4f7'));
    // Sense paleta, la del vent: 87 km/h ja és vermell.
    expect(windRgb(87)).toEqual(hex('#e8384f'));
  });

  it('la taula del jet arriba a 400 km/h i no barreja la del vent', () => {
    const jet = windLut('jet');
    const wind = windLut('wind');
    expect(jet.length).toBe(401 * 4);
    expect(wind.length).toBe(201 * 4);
    expect(Array.from(jet.slice(100 * 4, 100 * 4 + 3))).toEqual(hex('#1d4fbf'));
    expect(Array.from(wind.slice(100 * 4, 100 * 4 + 3))).not.toEqual(hex('#1d4fbf'));
  });

  it('una rajola del jet té els colors del jet: 70 m/s (252 km/h) és vermell, no el rosa pàl·lid del vent', () => {
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    const flat = (n: number) => new Float32Array(4 * 4).fill(n);
    const jet: WindGrid = { u: flat(70), v: flat(0), nx: 4, ny: 4, lon0: -10, lat0: 35, dx: 10, dy: 10 };
    const asJet = renderWindTile(jet, 2, 2, 1, 8, 'jet');
    const asWind = renderWindTile(jet, 2, 2, 1, 8);
    expect(Array.from(asJet!.data.slice(0, 3))).toEqual(windRgb(252, JET_STOPS));
    expect(Array.from(asWind!.data.slice(0, 3))).toEqual(windRgb(200));
    vi.unstubAllGlobals();
  });

  it('la llegenda va de 50 a 350 km/h, amb les parades al seu lloc', () => {
    const g = jetLegendGradient(JET_LEGEND.min, JET_LEGEND.max);
    expect(g.startsWith(`linear-gradient(to right, rgb(${windRgb(50, JET_STOPS).join(',')}) 0.0%`)).toBe(true);
    expect(g).toContain('#1d4fbf 16.7%');
    expect(g).toContain('#e8384f 66.7%');
    expect(g.endsWith(`rgb(${windRgb(350, JET_STOPS).join(',')}) 100.0%)`)).toBe(true);
    expect(JET_LEGEND.ticks[0]).toBe(JET_LEGEND.min);
    expect(JET_LEGEND.ticks[JET_LEGEND.ticks.length - 1]).toBe(JET_LEGEND.max);
  });

  it('el jet té la seva paleta; el vent i les ratxes, la mateixa', () => {
    expect(paletteForMode('jet')).toBe('jet');
    expect(paletteForMode('wind')).toBe('wind');
    expect(paletteForMode('gusts')).toBe('wind');
  });
});

describe('rajoles a la línia de canvi de data', () => {
  // jsdom no té ImageData.
  class FakeImageData { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} }
  // Una graella de 160° a 200° (zoom 3: cada rajola fa 45°).
  const crossing: SpeedGrid = { nx: 5, ny: 5, lon0: 160, lat0: 0, dx: 10, dy: 10, speed: new Float32Array(25).fill(10) };
  const painted = (image: ImageData | null, column: number) => image!.data[(4 * image!.width + column) * 4 + 3] === 255;

  it('pinta les dues rajoles que es toquen als 180°, i cap de les altres', () => {
    vi.stubGlobal('ImageData', FakeImageData);
    try {
      const west = renderWindTile(crossing, 3, 7, 3, 8); // de 135° a 180°
      const east = renderWindTile(crossing, 3, 0, 3, 8); // de -180° a -135°
      // Fins a la línia mateixa, per totes dues bandes; més enllà de la graella, transparent.
      expect([painted(west, 7), painted(west, 0)]).toEqual([true, false]);
      expect([painted(east, 0), painted(east, 7)]).toEqual([true, false]);
      for (const x of [1, 2, 3, 4, 5, 6]) expect(renderWindTile(crossing, 3, x, 3, 8)).toBeNull();
      // La mateixa zona comptada des de l'altre costat (de -200° a -160°).
      expect(renderWindTile({ ...crossing, lon0: -200 }, 3, 7, 3, 8)).toEqual(west);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
