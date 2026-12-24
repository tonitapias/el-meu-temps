// src/utils/rainForecast.test.ts
import { describe, it, expect } from 'vitest';
import { DEFAULT_OVERLAYS } from './radarLayerPrefs';
import {
  RAIN_FORECAST_STEPS,
  canShowRainForecast,
  rainColumnLevel,
  rainForecastColor,
  rainForecastColorScale,
  rainForecastOverlays,
  rainForecastThemeFor,
  rainPeriodAt,
  rainTimelineSteps
} from './rainForecast';

const HOUR = 3600;
const at = (iso: string) => Date.parse(iso) / 1000;
/** Les hores d'un model: `n` cada `step` hores, a continuació de les que ja hi ha. */
const run = (start: string, ...parts: Array<[step: number, n: number]>) => {
  const times = [at(start)];
  for (const [step, n] of parts) for (let k = 0; k < n; k++) times.push(times[times.length - 1] + step * HOUR);
  return times.map((t) => new Date(t * 1000).toISOString().replace(':00.000Z', 'Z'));
};
// Com les de l'ECMWF el 24/12/2026: el de 9 km, 90 h d'una en una; el de 25 km, 144 h de tres en tres.
const FINE = run('2026-12-23T12:00:00Z', [1, 90], [3, 18], [6, 36]);
const COARSE = run('2026-12-23T12:00:00Z', [3, 48], [6, 36]);

describe('rainTimelineSteps', () => {
  const now = at('2026-12-24T00:35:00Z');
  const steps = rainTimelineSteps(now, FINE, COARSE);

  it("comença per l'hora que ve, que és la que porta la pluja d'ara", () => {
    expect(steps[0]).toBe(at('2026-12-24T01:00:00Z'));
    expect(rainTimelineSteps(at('2026-12-24T01:00:00Z'), FINE, COARSE)[0]).toBe(at('2026-12-24T01:00:00Z'));
  });

  it("d'hora en hora mentre el model de 9 km en dona, i de tres en tres fins a l'última", () => {
    const hourlyEnd = at('2026-12-27T06:00:00Z');
    const gaps = steps.slice(1).map((t, k) => [t, t - steps[k]]);
    expect(gaps.filter(([t]) => t <= hourlyEnd).every(([, gap]) => gap === HOUR)).toBe(true);
    expect(gaps.filter(([t]) => t > hourlyEnd).every(([, gap]) => gap === 3 * HOUR)).toBe(true);
    expect(steps[steps.length - 1]).toBe(at('2026-12-29T12:00:00Z'));
  });

  it('sense el de 9 km, de tres en tres des del principi; sense cap model, només ara', () => {
    expect(rainTimelineSteps(now, [], COARSE).slice(0, 3)).toEqual([at('2026-12-24T01:00:00Z'), at('2026-12-24T03:00:00Z'), at('2026-12-24T06:00:00Z')]);
    expect(rainTimelineSteps(now, [], [])).toEqual([at('2026-12-24T01:00:00Z')]);
  });
});

describe('rainPeriodAt', () => {
  it("el fitxer que porta la pluja d'aquella hora, no el més proper", () => {
    expect(rainPeriodAt(FINE, at('2026-12-24T15:00:00Z'))).toEqual({ valid: '2026-12-24T15:00Z', hours: 1 });
    // A les 13 h, el de 25 km més proper és el de les 12, que porta la de 9 a 12.
    expect(rainPeriodAt(COARSE, at('2026-12-24T13:00:00Z'))).toEqual({ valid: '2026-12-24T15:00Z', hours: 3 });
    expect(rainPeriodAt(COARSE, at('2026-12-24T12:00:00Z'))).toEqual({ valid: '2026-12-24T12:00Z', hours: 3 });
  });

  it("res abans de la primera hora amb pluja, després de l'última ni on el model en dona de sis en sis", () => {
    expect(rainPeriodAt(FINE, at('2026-12-23T12:00:00Z'))).toBeNull();
    expect(rainPeriodAt(FINE, at('2026-12-23T13:00:00Z'))).toEqual({ valid: '2026-12-23T13:00Z', hours: 1 });
    expect(rainPeriodAt(COARSE, at('2026-12-30T00:00:00Z'))).toBeNull();
    expect(rainPeriodAt(FINE.slice(0, 5), at('2026-12-24T00:00:00Z'))).toBeNull();
    expect(rainPeriodAt([], at('2026-12-24T00:00:00Z'))).toBeNull();
  });
});

describe('què es dibuixa', () => {
  it('amb la Pluja encesa, llevat que hi hagi la temperatura de fons', () => {
    expect(canShowRainForecast({ ...DEFAULT_OVERLAYS, precip: true })).toBe(true);
    expect(canShowRainForecast({ ...DEFAULT_OVERLAYS, precip: false })).toBe(false);
    expect(canShowRainForecast({ ...DEFAULT_OVERLAYS, precip: true, airmass: true, airmassSurface: true })).toBe(false);
    // Les Masses d'aire del satèl·lit no són la temperatura.
    expect(canShowRainForecast({ ...DEFAULT_OVERLAYS, precip: true, airmass: true, airmassSurface: false })).toBe(true);
  });

  it("fora el radar, els satèl·lits i tot el que és d'ara; les isobares i els noms es queden", () => {
    const all = Object.fromEntries(Object.keys(DEFAULT_OVERLAYS).map((k) => [k, true])) as unknown as typeof DEFAULT_OVERLAYS;
    expect(rainForecastOverlays(all)).toMatchObject({
      precip: false, lightning: false, night: false, nasaFires: false, nasaReal: false,
      satIR: false, hdMeteosat: false, hdGoes: false, hdHimawari: false, airmass: false, isobars: true, labels: true
    });
  });
});

describe('colors', () => {
  it('cada graó comença al seu llindar, i per sota de 0,1 mm/h no hi ha color', () => {
    expect(rainForecastColor(0.09, 'dark')).toBeNull();
    RAIN_FORECAST_STEPS.forEach(({ from, dark, light }) => {
      expect(rainForecastColor(from, 'dark')).toBe(`rgb(${dark.slice(0, 3).join(', ')})`);
      expect(rainForecastColor(from, 'light')).toBe(`rgb(${light.slice(0, 3).join(', ')})`);
    });
    expect(rainForecastColor(80, 'dark')).toBe(rainForecastColor(20, 'dark'));
  });

  it("l'escala de la biblioteca: un color per llindar, i el primer és transparent", () => {
    const scale = rainForecastColorScale();
    expect(scale.breakpoints).toEqual([0, 0.1, 0.5, 1, 2, 5, 10, 20]);
    for (const colors of [scale.colors.dark, scale.colors.light]) {
      expect(colors).toHaveLength(scale.breakpoints.length);
      expect(colors[0][3]).toBe(0);
      expect(colors.slice(1).every((c) => c[3] > 0.6)).toBe(true);
    }
  });

  it('sobre el mapa clar i el relleu, els colors del mapa clar', () => {
    expect((['dark', 'black_marble', 'sat_optic', 'light', 'relief'] as const).map(rainForecastThemeFor)).toEqual(['dark', 'dark', 'dark', 'light', 'light']);
  });

  it('la columna creix amb la pluja i no passa de dalt', () => {
    const levels = [0, 0.1, 0.3, 0.5, 1, 2, 5, 10, 20, 60].map(rainColumnLevel);
    expect(levels[0]).toBeLessThan(0.1);
    levels.slice(1).forEach((l, k) => expect(l).toBeGreaterThan(levels[k]));
    expect(levels[levels.length - 1]).toBeLessThanOrEqual(1);
  });
});
