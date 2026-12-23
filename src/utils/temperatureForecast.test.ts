import { describe, it, expect } from 'vitest';
import { DEFAULT_OVERLAYS } from './radarLayerPrefs';
import { nearestStepIndex, temperatureColumnLevels, temperatureForecastOverlays, temperatureTimelineSteps } from './temperatureForecast';

const H = 3600;
const at = (iso: string) => Date.parse(iso) / 1000;

describe('temperatureForecastOverlays', () => {
  it('treu el que és d\'ara mateix i deixa la temperatura, les isobares i els noms com els té l\'usuari', () => {
    const mine = { ...DEFAULT_OVERLAYS, satIR: false, airmass: true, airmassSurface: true, temperatureMid: true, isobars: true, labels: true, nasaFires: true };
    expect(temperatureForecastOverlays(mine)).toEqual({ ...mine, precip: false, lightning: false, night: false, nasaFires: false });
  });
});

describe('temperatureTimelineSteps', () => {
  const now = at('2026-12-23T20:05:00Z');
  const last = at('2026-12-29T12:00:00Z');

  it('a 2 m, d\'hora en hora els dos primers dies i de tres en tres després', () => {
    const steps = temperatureTimelineSteps('surface', now, last);
    expect(steps[0]).toBe(at('2026-12-23T20:00:00Z'));
    expect(steps[1] - steps[0]).toBe(H);
    expect(steps[steps.length - 1]).toBe(last);
    expect(steps[steps.length - 1] - steps[steps.length - 2]).toBe(3 * H);
  });

  it('en alçada, de tres en tres des del principi: les hores que té el model', () => {
    for (const level of ['mid', 'upper'] as const) {
      const steps = temperatureTimelineSteps(level, now, last);
      expect(steps[0]).toBe(at('2026-12-23T21:00:00Z'));
      expect(new Set(steps.slice(1).map((s, i) => s - steps[i]))).toEqual(new Set([3 * H]));
      expect(steps[steps.length - 1]).toBe(last);
    }
  });

  it('sense saber fins on arriba el model, només l\'hora d\'ara', () => {
    expect(temperatureTimelineSteps('surface', now, now)).toHaveLength(1);
    expect(temperatureTimelineSteps('upper', now, now)).toEqual([at('2026-12-23T21:00:00Z')]);
  });

  it('en canviar de nivell, el pas més proper a l\'hora que es mirava', () => {
    const steps = temperatureTimelineSteps('mid', now, last);
    expect(steps[nearestStepIndex(steps, at('2026-12-24T14:00:00Z'))]).toBe(at('2026-12-24T15:00:00Z'));
    expect(nearestStepIndex(steps, 0)).toBe(0);
  });
});

describe('temperatureColumnLevels', () => {
  it('de la més freda a la més càlida d\'aquests dies, també sota zero', () => {
    const levels = temperatureColumnLevels([-30, -20, null, -10]);
    expect(levels[0]).toBeCloseTo(0.2);
    expect(levels[1]).toBeCloseTo(0.6);
    expect(levels[2]).toBeNull();
    expect(levels[3]).toBeCloseTo(1);
  });

  it('amb un temps estable, un parell de graus no semblen un gran canvi', () => {
    const [low, high] = temperatureColumnLevels([12, 14]) as number[];
    expect(high - low).toBeCloseTo(0.16);
    expect((low + high) / 2).toBeCloseTo(0.6);
  });

  it('sense dades, cap columna', () => {
    expect(temperatureColumnLevels([null, null])).toEqual([null, null]);
  });
});
