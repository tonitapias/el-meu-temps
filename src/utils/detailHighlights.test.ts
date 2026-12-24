// src/utils/detailHighlights.test.ts
// Què puja a «Destaca ara» a la pestanya Detall, just a cada costat de cada límit.
import { describe, it, expect } from 'vitest';
import { isDetailHighlighted, splitDetailWidgets } from './detailHighlights';
import { buildDetailReadings, type DetailReadings } from './detailReadings';
import { DETAIL_TAB_WIDGETS } from '../components/tabs/dashboardTabs';
import { ALL_DETAIL_WIDGETS } from '../components/detailWidgetIds';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';

// Un dia tranquil a Barcelona: res fora del normal.
const CALM: DetailReadings = {
  windKmh: 8, windDegrees: 90, gustKmh: 20, uvIndex: 1.2, visibility: { meters: 24000, bound: null }, fog: false,
  cloudLow: 10, cloudMid: 0, cloudHigh: 30, pressureHpa: 1018, pressureDelta: 0.6, humidity: 60, dewPoint: 9,
  hourIndex: 12, capeSeries: [], cape: 60, aqiCurrent: { european_aqi: 35 }, freezingLevel: 2600, snowInversion: false,
  precipitating: false, showSnowLevel: true, elevation: 12,
};
const on = (id: Parameters<typeof isDetailHighlighted>[0], patch: Partial<DetailReadings>) => isDetailHighlighted(id, { ...CALM, ...patch });

describe('isDetailHighlighted — els límits', () => {
  it('vent: 51 km/h de vent o de ratxa (força 7), sobre la xifra que es veu', () => {
    expect(on('wind', { gustKmh: 50.4 })).toBe(false);
    expect(on('wind', { gustKmh: 50.6 })).toBe(true);
    expect(on('wind', { windKmh: 51, gustKmh: undefined })).toBe(true);
  });

  it("UV: a partir de 3, el llindar de l'OMS", () => {
    expect(on('uv', { uvIndex: 2.4 })).toBe(false);
    expect(on('uv', { uvIndex: 2.5 })).toBe(true);
  });

  it('visibilitat: només amb boira confirmada, per baixa que sigui la xifra del model', () => {
    expect(on('visibility', { visibility: { meters: 2000, bound: 'min' } })).toBe(false);
    expect(on('visibility', { visibility: { meters: 900, bound: null } })).toBe(false);
    expect(on('visibility', { visibility: { meters: 900, bound: null }, fog: true })).toBe(true);
    expect(on('visibility', { visibility: { meters: 1000, bound: 'max' }, fog: true })).toBe(true);
  });

  it('aire: «Dolenta» o pitjor en les dues escales; «Moderada» no, que a Barcelona ho és gairebé cada dia', () => {
    expect(on('aqi', { aqiCurrent: { european_aqi: 42 } })).toBe(false);
    expect(on('aqi', { aqiCurrent: { european_aqi: 60 } })).toBe(false);
    expect(on('aqi', { aqiCurrent: { european_aqi: 61 } })).toBe(true);
    expect(on('aqi', { aqiCurrent: { us_aqi: 90 } })).toBe(false);
    expect(on('aqi', { aqiCurrent: { us_aqi: 120 } })).toBe(true);
  });

  it('pressió: més de 3,5 hPa en 3 h, pujant o baixant', () => {
    expect(on('pressure', { pressureDelta: 3.5 })).toBe(false);
    expect(on('pressure', { pressureDelta: 3.6 })).toBe(true);
    expect(on('pressure', { pressureDelta: -3.6 })).toBe(true);
  });

  it('rosada a partir de 24° (a 18°, a la costa destacaria gairebé tot l\'estiu) i CAPE a partir de 1.200 J/kg', () => {
    expect(on('dewPoint', { dewPoint: 21 })).toBe(false);
    expect(on('dewPoint', { dewPoint: 23.4 })).toBe(false);
    expect(on('dewPoint', { dewPoint: 23.6 })).toBe(true);
    expect(on('cape', { cape: 1199 })).toBe(false);
    expect(on('cape', { cape: 1200 })).toBe(true);
  });

  it('cota de neu: a menys de 500 m per sobre del lloc, o a qualsevol cota', () => {
    // Cota = isoterma − 300 m.
    expect(on('snowLevel', { freezingLevel: 1800, elevation: 1000 })).toBe(false);
    expect(on('snowLevel', { freezingLevel: 1790, elevation: 1000 })).toBe(true);
    expect(on('snowLevel', { freezingLevel: 900, elevation: 1000 })).toBe(true);
    expect(on('snowLevel', { freezingLevel: 200, elevation: null })).toBe(true);
    // Sense altitud no se sap si és a prop: no destaca.
    expect(on('snowLevel', { freezingLevel: 900, elevation: null })).toBe(false);
  });

  it('inversió: una nit freda no destaca; si a més precipita, sí (sovint és pluja que es glaça)', () => {
    expect(on('snowLevel', { freezingLevel: 1420, elevation: 200, snowInversion: true })).toBe(false);
    expect(on('snowLevel', { freezingLevel: 1420, elevation: 200, snowInversion: true, precipitating: true })).toBe(true);
  });

  it('els núvols i la temperatura no destaquen mai', () => {
    expect(on('cloudLayers', { cloudLow: 100, cloudMid: 100, cloudHigh: 100 })).toBe(false);
    expect(on('temperature', {})).toBe(false);
  });
});

describe('splitDetailWidgets', () => {
  it('un dia tranquil: tot a la resta, en l\'ordre de sempre', () => {
    const { highlighted, rest } = splitDetailWidgets(DETAIL_TAB_WIDGETS, CALM);
    expect(highlighted).toEqual([]);
    expect(rest).toEqual(DETAIL_TAB_WIDGETS.filter(id => id !== 'temperature'));
  });

  it('els que destaquen pugen sense canviar d\'ordre, i cap giny no es perd ni surt dues vegades', () => {
    const { highlighted, rest } = splitDetailWidgets(DETAIL_TAB_WIDGETS, { ...CALM, cape: 2050, dewPoint: 25, aqiCurrent: { european_aqi: 78 } });
    expect(highlighted).toEqual(['aqi', 'dewPoint', 'cape']);
    expect(['temperature', ...highlighted, ...rest].sort()).toEqual([...ALL_DETAIL_WIDGETS].sort());
  });

  it('la cota de neu no surt enlloc si la isoterma és massa alta', () => {
    const { highlighted, rest } = splitDetailWidgets(DETAIL_TAB_WIDGETS, { ...CALM, freezingLevel: 4000, showSnowLevel: false });
    expect([...highlighted, ...rest]).not.toContain('snowLevel');
  });

  it('sense cap dada no destaca res: mai un avís inventat', () => {
    const empty = buildDetailReadings({
      weatherData: { current: { time: '2026-12-24T12:00' }, hourly: {}, daily: {} } as unknown as ExtendedWeatherData,
      aqiData: null, effectiveCode: null, freezingLevel: null, snowInversion: false,
    });
    expect(splitDetailWidgets(DETAIL_TAB_WIDGETS, empty).highlighted).toEqual([]);
  });
});
