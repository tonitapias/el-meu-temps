// src/utils/satelliteHistory.test.ts
import { describe, it, expect } from 'vitest';
import { loadRadarLayers } from './radarLayerPrefs';
import type { Overlays } from './radarPhysics';
import {
  daylightColumn, hasSatelliteHistory, satelliteHistoryOverlays, satelliteHistorySteps, satelliteTrackOf, withoutSatellites
} from './satelliteHistory';

const at = (iso: string) => Date.parse(iso) / 1000;
const NOW = at('2026-12-23T16:12:00Z');
const NONE: Overlays = { ...loadRadarLayers(41.4, 2.2).overlays, satIR: false, hdMeteosat: false, hdGoes: false, hdHimawari: false, hdColour: false, airmass: false, airmassSurface: false };
const ready = <T,>(timeline: T) => ({ status: 'ready' as const, timeline, nowSec: NOW });
const slot = (iso: string, cadence: number) => ({ latest: at(iso), cadence, source: 'caps' as const });
const gibs = (iso: string) => ({ ...slot(iso, 600), slots: [at(iso) - 600, at(iso)] });
const timelines = {
  meteosat: ready({ layer: 'mtg' as const, ...slot('2026-12-23T15:50:00Z', 600), colour: slot('2026-12-23T15:40:00Z', 600) }),
  goes: ready({ ir: gibs('2026-12-23T15:30:00Z'), colour: gibs('2026-12-23T15:10:00Z') }),
  himawari: ready({ ir: gibs('2026-12-23T15:20:00Z'), colour: null }),
  airmass: ready({ msg: slot('2026-12-23T15:45:00Z', 900), ring: slot('2026-12-23T12:00:00Z', 10800) })
};

describe('capes amb 24 hores', () => {
  it('els «Núvols», en color o en infraroig, i les Masses d\'aire; ni la temperatura, ni cap', () => {
    expect(hasSatelliteHistory({ ...NONE, hdMeteosat: true })).toBe(true);
    expect(hasSatelliteHistory({ ...NONE, hdGoes: true })).toBe(true);
    expect(hasSatelliteHistory({ ...NONE, airmass: true })).toBe(true);
    expect(hasSatelliteHistory({ ...NONE, airmass: true, airmassSurface: true })).toBe(false);
    expect(hasSatelliteHistory({ ...NONE, satIR: true })).toBe(true);
    expect(hasSatelliteHistory(NONE)).toBe(false);
  });

  it('amaguen la pluja i els llamps, i la resta es queda', () => {
    const o = { ...NONE, hdMeteosat: true, precip: true, lightning: true, isobars: true, night: true };
    expect(satelliteHistoryOverlays(o)).toEqual({ ...o, precip: false, lightning: false });
  });

  it('withoutSatellites: només treu el satèl·lit', () => {
    const o = { ...NONE, hdGoes: true, isobars: true };
    expect(withoutSatellites(o)).toEqual({ ...o, hdGoes: false });
  });
});

describe('satelliteTrackOf', () => {
  it('l\'última imatge publicada de cada satèl·lit, en infraroig o en color', () => {
    expect(satelliteTrackOf({ ...NONE, hdMeteosat: true }, timelines, 'msg')).toEqual({ agency: 'meteosat', variant: 'mtg', latest: at('2026-12-23T15:50:00Z') });
    expect(satelliteTrackOf({ ...NONE, hdMeteosat: true, hdColour: true }, timelines, 'msg')).toEqual({ agency: 'meteosat', variant: 'mtgColour', latest: at('2026-12-23T15:40:00Z') });
    expect(satelliteTrackOf({ ...NONE, hdGoes: true, hdColour: true }, timelines, 'msg')).toEqual({ agency: 'goes', variant: 'gibsColour', latest: at('2026-12-23T15:10:00Z') });
    // Himawari no té color: l'infraroig.
    expect(satelliteTrackOf({ ...NONE, hdHimawari: true, hdColour: true }, timelines, 'msg')).toEqual({ agency: 'himawari', variant: 'gibs', latest: at('2026-12-23T15:20:00Z') });
  });

  it('les Masses d\'aire, d\'on mira el mapa: Meteosat o el mosaic', () => {
    expect(satelliteTrackOf({ ...NONE, airmass: true }, timelines, 'msg')).toMatchObject({ variant: 'airmassMsg', latest: at('2026-12-23T15:45:00Z') });
    expect(satelliteTrackOf({ ...NONE, airmass: true }, timelines, 'ring')).toMatchObject({ variant: 'airmassRing', latest: at('2026-12-23T12:00:00Z') });
  });

  it('null mentre no se sap l\'última imatge, o amb l\'IR global, que no en té de tan enrere', () => {
    const pending = { ...timelines, meteosat: { status: 'pending' as const, timeline: null, nowSec: 0 } };
    expect(satelliteTrackOf({ ...NONE, hdMeteosat: true }, pending, 'msg')).toBeNull();
    expect(satelliteTrackOf({ ...NONE, satIR: true }, timelines, 'msg')).toBeNull();
  });

  it('si el servidor no en diu l\'hora, una de calculada', () => {
    const failed = { ...timelines, meteosat: { status: 'failed' as const, timeline: null, nowSec: NOW } };
    expect(satelliteTrackOf({ ...NONE, hdMeteosat: true }, failed, 'msg')).toMatchObject({ latest: at('2026-12-23T15:40:00Z') });
  });
});

describe('satelliteHistorySteps', () => {
  const iso = (steps: number[]) => steps.map((s) => new Date(s * 1000).toISOString().slice(5, 16));

  it('les hores en punt de les últimes 24 h i, al final, l\'última imatge', () => {
    const steps = iso(satelliteHistorySteps({ variant: 'mtg', latest: at('2026-12-23T15:50:00Z') }));
    expect(steps).toHaveLength(25);
    expect(steps[0]).toBe('12-22T16:00');
    expect(steps.slice(-2)).toEqual(['12-23T15:00', '12-23T15:50']);
  });

  it('sense la en punt de just abans de l\'última', () => {
    expect(iso(satelliteHistorySteps({ variant: 'mtg', latest: at('2026-12-23T15:10:00Z') })).slice(-2)).toEqual(['12-23T14:00', '12-23T15:10']);
    expect(iso(satelliteHistorySteps({ variant: 'mtg', latest: at('2026-12-23T15:00:00Z') })).slice(-2)).toEqual(['12-23T14:00', '12-23T15:00']);
  });

  it('el mosaic, cada 3 hores: nou imatges', () => {
    const steps = iso(satelliteHistorySteps({ variant: 'airmassRing', latest: at('2026-12-23T12:00:00Z') }));
    expect(steps).toEqual(['12-22T12:00', '12-22T15:00', '12-22T18:00', '12-22T21:00', '12-23T00:00', '12-23T03:00', '12-23T06:00', '12-23T09:00', '12-23T12:00']);
  });
});

describe('daylightColumn', () => {
  it('de nit, un fil; de dia, més alta com més amunt és el sol', () => {
    const [night, dusk, low, high] = [-30, 1, 20, 90].map(daylightColumn);
    expect(night.level).toBeLessThan(0.2);
    expect(low.level).toBeGreaterThan(night.level);
    expect(high.level).toBeCloseTo(1);
    expect(new Set([night.color, dusk.color, low.color]).size).toBe(3);
    expect(high.color).toBe(low.color);
  });
});
