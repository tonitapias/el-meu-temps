// src/utils/mapProbe.test.ts
import { describe, it, expect } from 'vitest';
import { probeMainText, probeSubText, rainPeriodText, sampleRain, sampleShownWind, sampleTemperature, windFromDeg, type MapProbeValue } from './mapProbe';
import { getCardinalLabel } from './astronomyMath';
import type { SpeedGrid, WindGrid } from './windField';

// Graella de 2×2 cel·les d'1° amb el mateix valor a totes (la interpolació el torna igual a dins).
const geometry = { nx: 2, ny: 2, lon0: 2, lat0: 41, dx: 1, dy: 1 };
const windGrid = (u: number, v: number): WindGrid => ({ ...geometry, u: Float32Array.of(u, u, u, u), v: Float32Array.of(v, v, v, v) });
const speedGrid = (s: number): SpeedGrid => ({ ...geometry, speed: Float32Array.of(s, s, s, s) });
const shown = (wind: WindGrid, colors: WindGrid | SpeedGrid = wind) => ({
  wind: { grid: wind, label: 'AROME HD', validSec: 1000 },
  colors: { grid: colors, label: colors === wind ? 'AROME HD' : 'ARPEGE', validSec: 3600 }
});

describe('windFromDeg', () => {
  it('diu d\'on ve el vent, com els meteoròlegs (0 = del nord, 90 = de l\'est)', () => {
    expect(windFromDeg(0, -5)).toBeCloseTo(0); // bufa cap al sud: ve del nord
    expect(windFromDeg(-5, 0)).toBeCloseTo(90); // bufa cap a l'oest: ve de l'est
    expect(windFromDeg(0, 5)).toBeCloseTo(180);
    expect(windFromDeg(5, 0)).toBeCloseTo(270);
    expect(windFromDeg(3, -3)).toBeCloseTo(315); // mestral: del nord-oest cap al sud-est
  });
});

describe('sampleShownWind', () => {
  it('vent mitjà: km/h, d\'on ve i el model i l\'hora dels colors', () => {
    const v = sampleShownWind(shown(windGrid(3, -4)), 41.5, 2.5);
    expect(v).toMatchObject({ kind: 'wind', gust: false, label: 'AROME HD', validSec: 3600 });
    if (v?.kind !== 'wind') throw new Error('vent');
    expect(v.kmh).toBeCloseTo(18); // 5 m/s
    expect(v.fromDeg).toBeCloseTo(windFromDeg(3, -4));
  });

  it('amb els colors de ratxes, la ratxa (i la direcció del vent mitjà)', () => {
    const v = sampleShownWind(shown(windGrid(0, -5), speedGrid(20)), 41.5, 2.5);
    if (v?.kind !== 'wind') throw new Error('vent');
    expect(v).toMatchObject({ gust: true, label: 'ARPEGE' });
    expect(v.kmh).toBeCloseTo(72);
    expect(v.fromDeg).toBeCloseTo(0);
  });

  it('fora de la graella o sense dada: res', () => {
    expect(sampleShownWind(shown(windGrid(3, -4)), 45, 2.5)).toBeNull();
    expect(sampleShownWind(shown(windGrid(NaN, NaN)), 41.5, 2.5)).toBeNull();
    expect(sampleShownWind(shown(windGrid(1, 1), speedGrid(NaN)), 41.5, 2.5)).toBeNull();
    expect(sampleShownWind(null, 41.5, 2.5)).toBeNull();
  });

  it('el jet: la velocitat i la direcció del vent a 250 hPa, amb el nivell', () => {
    const jet = windGrid(60, 0);
    const v = sampleShownWind({ wind: { grid: jet, label: 'ECMWF', validSec: 3600 }, colors: { grid: jet, label: 'ECMWF', validSec: 3600 }, hpa: 250 }, 41.5, 2.5);
    expect(v).toMatchObject({ kind: 'wind', gust: false, label: 'ECMWF', hpa: 250 });
    if (v?.kind !== 'wind') throw new Error('vent');
    expect(v.kmh).toBeCloseTo(216);
    expect(v.fromDeg).toBeCloseTo(270);
    // El vent a 10 m no porta nivell.
    expect(sampleShownWind(shown(windGrid(3, -4)), 41.5, 2.5)).not.toHaveProperty('hpa');
  });

  it('una ratxa on no hi ha vent mitjà: la ratxa, sense direcció', () => {
    const v = sampleShownWind(shown(windGrid(NaN, NaN), speedGrid(10)), 41.5, 2.5);
    expect(v).toMatchObject({ kind: 'wind', gust: true, fromDeg: null });
  });
});

describe('la pluja prevista', () => {
  const layer = { omUrl: 'om://rain', label: 'ECMWF', validSec: 7200, hours: 3 };
  it("els mm/h de la capa que es veu, amb les hores que porta; sense dades, encara res", async () => {
    expect(await sampleRain([layer], async () => ({ value: 1.24 }))).toEqual({ kind: 'rain', mmPerHour: 1.24, label: 'ECMWF', validSec: 7200, hours: 3 });
    expect(await sampleRain([layer], async () => { throw new Error('sense dades'); })).toBeUndefined();
    expect(await sampleRain([], async () => ({ value: 1 }))).toBeUndefined();
  });

  it('«1,2 mm/h», «12 mm/h» o la paraula de sec, i les hores que cobreix', () => {
    const text = (mmPerHour: number) => probeMainText({ kind: 'rain', mmPerHour, label: 'ECMWF', validSec: 7200, hours: 1 }, 'C', 'ca', 'Sec');
    expect([0, 0.09, 0.1, 1.24, 9.94, 9.96, 12.3].map(text)).toEqual(['Sec', 'Sec', '0,1 mm/h', '1,2 mm/h', '9,9 mm/h', '10 mm/h', '12 mm/h']);
    expect(rainPeriodText(15 * 3600, 3, (sec) => `${sec / 3600}:00`)).toBe('12:00–15:00');
  });
});

describe('sampleTemperature', () => {
  const hd = { omUrl: 'om://hd', label: 'AROME HD', validSec: 7200 };
  const global = { omUrl: 'om://global', label: 'ECMWF IFS', validSec: 7200 };

  it('de l\'HD si hi té dada', async () => {
    const v = await sampleTemperature([hd, global], async (url) => ({ value: url === 'om://hd' ? 7.6 : 9 }));
    expect(v).toEqual({ kind: 'temperature', celsius: 7.6, label: 'AROME HD', validSec: 7200 });
  });

  it('fora del domini de l\'HD (NaN) o amb l\'HD encara sense dades (error), del global', async () => {
    const nan = await sampleTemperature([hd, global], async (url) => ({ value: url === 'om://hd' ? NaN : 9 }));
    expect(nan).toMatchObject({ celsius: 9, label: 'ECMWF IFS' });
    const thrown = await sampleTemperature([hd, global], async (url) => {
      if (url === 'om://hd') throw new Error('State not found for key');
      return { value: 9 };
    });
    expect(thrown).toMatchObject({ celsius: 9, label: 'ECMWF IFS' });
  });

  it('cap valor (encara sense dades, o tornant a llegir el fitxer per a una zona nova): undefined, «Carregant…»', async () => {
    expect(await sampleTemperature([], async () => ({ value: 1 }))).toBeUndefined();
    expect(await sampleTemperature([hd, global], async () => { throw new Error('State not found for key'); })).toBeUndefined();
    // El global cobreix tot el món: un NaN a totes les capes és que la biblioteca encara no té les dades.
    expect(await sampleTemperature([hd, global], async () => ({ value: NaN }))).toBeUndefined();
  });

  it('de la capa de 500 hPa, el valor diu el nivell', async () => {
    const upper = { omUrl: 'om://upper', label: 'ECMWF', validSec: 10800, level: 'upper' as const };
    expect(await sampleTemperature([upper], async () => ({ value: -31.4 })))
      .toEqual({ kind: 'temperature', celsius: -31.4, label: 'ECMWF', validSec: 10800, level: 'upper' });
  });

  it('de la de 850 hPa, també; de la de 2 m, sense nivell', async () => {
    const mid = { omUrl: 'om://mid', label: 'ECMWF', validSec: 10800, level: 'mid' as const };
    expect(await sampleTemperature([mid], async () => ({ value: -4.6 })))
      .toEqual({ kind: 'temperature', celsius: -4.6, label: 'ECMWF', validSec: 10800, level: 'mid' });
    const surface = { omUrl: 'om://sfc', label: 'AROME HD', validSec: 10800, level: 'surface' as const };
    expect(await sampleTemperature([surface], async () => ({ value: 7 })))
      .toEqual({ kind: 'temperature', celsius: 7, label: 'AROME HD', validSec: 10800 });
  });
});

describe('textos de l\'etiqueta', () => {
  const temp: MapProbeValue = { kind: 'temperature', celsius: 7.6, label: 'AROME HD', validSec: 0 };
  const wind: MapProbeValue = { kind: 'wind', kmh: 23.4, fromDeg: 315, gust: false, label: 'AROME', validSec: 0 };

  it('la temperatura en graus enters, amb la unitat de l\'app', () => {
    expect(probeMainText(temp, 'C')).toBe('8°');
    expect(probeMainText(temp, 'F')).toBe('46°');
    expect(probeMainText({ ...temp, celsius: -0.4 }, 'C')).toBe('0°');
  });

  it('el vent en km/h, amb d\'on ve i, si és la ratxa, la paraula', () => {
    expect(probeMainText(wind, 'C')).toBe('23 km/h');
    expect(probeSubText(temp, '20:00', 'ca', 'Ratxa')).toBe('AROME HD · 20:00');
    expect(probeSubText({ ...temp, label: 'ECMWF', level: 'upper' }, '21:00', 'ca', 'Ratxa')).toBe('500 hPa · ECMWF · 21:00');
    expect(probeSubText({ ...temp, label: 'ECMWF', level: 'mid' }, '21:00', 'ca', 'Ratxa')).toBe('850 hPa · ECMWF · 21:00');
    expect(probeSubText({ ...temp, level: 'surface' }, '20:00', 'ca', 'Ratxa')).toBe('AROME HD · 20:00');
    expect(probeSubText(wind, '20:00', 'ca', 'Ratxa')).toBe(`${getCardinalLabel(315, 'ca')} · AROME · 20:00`);
    expect(probeSubText({ ...wind, gust: true }, '20:00', 'en', 'Gust')).toBe(`Gust · ${getCardinalLabel(315, 'en')} · AROME · 20:00`);
    expect(probeSubText({ ...wind, fromDeg: null }, '20:00', 'ca', 'Ratxa')).toBe('AROME · 20:00');
    expect(probeSubText({ ...wind, fromDeg: 270, label: 'ECMWF', hpa: 250 }, '18:00', 'ca', 'Ratxa')).toBe(`250 hPa · ${getCardinalLabel(270, 'ca')} · ECMWF · 18:00`);
  });
});
