// src/utils/detailRow.test.ts
// Les files de «La resta»: el valor del giny i una segona dada curta, en els quatre idiomes; sense dada, «--».
import { describe, it, expect } from 'vitest';
import { buildDetailRow, type DetailRowId, type DetailRowOptions } from './detailRow';
import { buildDetailReadings, type DetailReadings } from './detailReadings';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';
import type { Language } from '../translations';

const R: DetailReadings = {
  windKmh: 3.2, windDegrees: 90, gustKmh: 6, uvIndex: 0, visibility: { meters: 2700, bound: null }, fog: false,
  cloudLow: 30, cloudMid: 0, cloudHigh: 0, pressureHpa: 1030.2, pressureDelta: 0.8, humidity: 56, dewPoint: 0.3,
  hourIndex: 0, capeSeries: [90], cape: 90, aqiCurrent: { european_aqi: 17 }, freezingLevel: 2905, snowInversion: false,
  precipitating: false, showSnowLevel: true, elevation: 10,
};
const row = (id: DetailRowId, patch: Partial<DetailReadings> = {}, opts: Partial<DetailRowOptions> = {}) => {
  const { value, note } = buildDetailRow(id, { ...R, ...patch }, { lang: 'ca', unit: 'C', aqiPending: false, snowMin48h: 2590, ...opts });
  return note === null ? value : `${value} | ${note}`;
};

describe('buildDetailRow', () => {
  it('vent: el nom de Beaufort, o les ratxes si passen de 5 km/h el vent mitjà (com la brúixola)', () => {
    expect(row('wind')).toBe('3 km/h E | Ventolina');
    expect(row('wind', { gustKmh: 30 })).toBe('3 km/h E | Ratxes de 30');
    expect(row('wind', { windDegrees: undefined })).toBe('3 km/h | Ventolina');
  });

  it('UV, núvols, pressió, rosada i aire', () => {
    expect(row('uv')).toBe('0,0 | Baix');
    expect(row('cloudLayers')).toMatch(/^\d+ % \| \S/);
    expect(row('pressure')).toBe('1030 hPa | Pujant lentament');
    expect(row('pressure', { pressureDelta: null })).toBe('1030 hPa');
    expect(row('dewPoint')).toBe("0° | 56 % d'humitat");
    expect(row('aqi')).toBe('Bona | AQI 17');
    expect(row('aqi', { aqiCurrent: { european_aqi: 42 } })).toBe('Moderada | AQI 42');
  });

  it("l'aire que encara ha d'arribar diu «Carregant…»; si ja no arribarà, «--»", () => {
    expect(row('aqi', { aqiCurrent: undefined }, { aqiPending: true })).toBe('Carregant…');
    expect(row('aqi', { aqiCurrent: undefined })).toBe('--');
  });

  it('visibilitat: la banda només si se sap; mai «Boira» sense boira confirmada', () => {
    expect(row('visibility')).toBe('2,7 km | Calitja');
    expect(row('visibility', { visibility: { meters: 24000, bound: null } })).toBe('24 km | Excel·lent');
    expect(row('visibility', { visibility: { meters: 2000, bound: 'min' } })).toBe('Més de 2 km');
    expect(row('visibility', { visibility: { meters: 1200, bound: null } })).toBe('1,2 km');
  });

  it('tempesta: estable o inestabilitat feble, amb el CAPE al costat', () => {
    expect(row('cape')).toBe('Aire estable | CAPE 90');
    expect(row('cape', { cape: 850 })).toBe('Inestabilitat feble | CAPE 850');
  });

  it('cota de neu: la d\'ara i la mínima de 48 h, en peus amb °F', () => {
    expect(row('snowLevel')).toBe('2605 m | Mínima 2590 m');
    expect(row('snowLevel', {}, { snowMin48h: null })).toBe('2605 m');
    expect(row('snowLevel', {}, { snowMin48h: 0 })).toBe('2605 m | 48 h: qualsevol cota');
    expect(row('snowLevel', { snowInversion: true })).toBe('Inversió | Més calor en altura');
    expect(row('snowLevel', {}, { unit: 'F', lang: 'en' })).toBe('8547 ft | Low 8497 ft');
  });

  it("en l'idioma de l'app", () => {
    const all = (lang: Language) => (['wind', 'uv', 'dewPoint', 'cape'] as const).map(id => row(id, { gustKmh: 30 }, { lang }));
    expect(all('es')).toEqual(['3 km/h E | Rachas de 30', '0,0 | Bajo', '0° | 56 % de humedad', 'Aire estable | CAPE 90']);
    expect(all('en')).toEqual(['3 km/h E | Gusts 30', '0.0 | Low', '0° | 56% humidity', 'Stable air | CAPE 90']);
    expect(all('fr')).toEqual(['3 km/h E | Rafales 30', '0,0 | Faible', "0° | 56 % d'humidité", 'Air stable | CAPE 90']);
  });

  it('sense dada, «--» i res més', () => {
    const empty = buildDetailReadings({
      weatherData: { current: { time: '2026-12-24T12:00' }, hourly: {}, daily: {} } as unknown as ExtendedWeatherData,
      aqiData: null, effectiveCode: null, freezingLevel: null, snowInversion: false,
    });
    for (const id of ['wind', 'uv', 'visibility', 'aqi', 'cloudLayers', 'pressure', 'dewPoint', 'cape', 'snowLevel'] as const) {
      expect(buildDetailRow(id, empty, { lang: 'ca', unit: 'C', aqiPending: false, snowMin48h: null })).toEqual({ value: '--', note: null });
    }
  });
});
