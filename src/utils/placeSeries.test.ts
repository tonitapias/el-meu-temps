import { describe, it, expect, vi, afterEach } from 'vitest';
import { REGIONAL_MODELS } from '../constants/regionalModels';
import { HD_SPATIAL_DOMAIN } from './surfaceTemperature';
import { apiModelOf, parsePlaceSeries, seriesAtSteps } from './placeSeries';
import { loadTemperatureSeries } from './temperatureForecast';
import { loadWindSeries } from './windPlaceSeries';

const H = 3600;
const DOMAINS = ['meteofrance_arome_france0025', 'meteofrance_arpege_europe', 'ecmwf_ifs025'];
const json = (values: Record<string, Array<number | null>>) => ({ hourly: { time: [0, H, 2 * H, 3 * H], ...values } });

describe('apiModelOf', () => {
  // Un nom que l'API no coneix faria fallar tota la petició (400): la barra es quedaria sense columnes.
  it('cada HD del mapa té a l\'API el nom que fa servir la resta de l\'app', () => {
    for (const model of REGIONAL_MODELS) {
      const domain = HD_SPATIAL_DOMAIN[model.id];
      if (domain) expect(apiModelOf(domain), model.id).toBe(model.apiModelId);
    }
    expect(apiModelOf('meteofrance_arome_france0025')).toBe('meteofrance_arome_france');
    expect(apiModelOf('ncep_gfs025')).toBe('gfs025');
  });
});

describe('la sèrie del lloc', () => {
  const series = parsePlaceSeries(json({
    wind_speed_10m_meteofrance_arome_france: [10, 11, null, null],
    wind_speed_10m_meteofrance_arpege_europe: [20, 21, 22, null],
    wind_speed_10m_ecmwf_ifs025: [30, 31, 32, 33]
  }), DOMAINS, 'wind_speed_10m');

  it('a cada hora, el model que pinta el mapa i, on no arriba, el següent', () => {
    expect(seriesAtSteps(series, [0, H, 2 * H, 3 * H], DOMAINS[0])).toEqual([10, 11, 22, 33]);
  });

  it('amb el mapa allunyat, comença pel model d\'aquest zoom', () => {
    expect(seriesAtSteps(series, [0, 2 * H], DOMAINS[1])).toEqual([20, 22]);
    expect(seriesAtSteps(series, [0], DOMAINS[2])).toEqual([30]);
  });

  it('una hora que cap model té, null', () => {
    expect(seriesAtSteps(series, [9 * H], DOMAINS[0])).toEqual([null]);
  });

  // Nova York, ratxes de l'ARPEGE i del GFS (22-12-2026): l'ARPEGE no hi arriba i la resposta porta «wind_gusts_10m» sol.
  it('si només queda el global, l\'API en treu el nom del model', () => {
    const domains = ['meteofrance_arpege_europe', 'ncep_gfs025'];
    const only = parsePlaceSeries(json({ wind_gusts_10m: [40, 41, 42, 43] }), domains, 'wind_gusts_10m');
    expect(only.byDomain.meteofrance_arpege_europe.size).toBe(0);
    expect(seriesAtSteps(only, [H], domains[0])).toEqual([41]);
  });
});

describe('les peticions', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const paramsOf = (call: unknown[]) => Object.fromEntries(new URL(String(call[0])).searchParams);

  it('vent: una sola petició per lloc i mode, amb la cel·la del punt; una fallada no es desa', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementation(async () => new Response(JSON.stringify(json({ wind_speed_250hPa: [200, 201, 202, 203] }))));
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadWindSeries(1, 2, ['ecmwf_ifs025'], 'jet')).rejects.toThrow('503');
    await Promise.all([loadWindSeries(1, 2, ['ecmwf_ifs025'], 'jet'), loadWindSeries(1, 2, ['ecmwf_ifs025'], 'jet')]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(paramsOf(fetchMock.mock.calls[1])).toMatchObject({
      hourly: 'wind_speed_250hPa', models: 'ecmwf_ifs025', cell_selection: 'nearest', wind_speed_unit: 'kmh', timeformat: 'unixtime'
    });
  });

  it('temperatura: la de la cel·la, sense corregir-la a l\'alçada del punt (com la pinta el mapa), al nivell que es mira', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(json({ temperature_850hPa: [1, 2, 3, 4] }))));
    vi.stubGlobal('fetch', fetchMock);
    const series = await loadTemperatureSeries(1, 2, ['ecmwf_ifs025'], 'mid');
    expect(seriesAtSteps(series, [H], 'ecmwf_ifs025')).toEqual([2]);
    expect(paramsOf(fetchMock.mock.calls[0] as unknown[])).toMatchObject({
      hourly: 'temperature_850hPa', models: 'ecmwf_ifs025', cell_selection: 'nearest', elevation: 'nan'
    });
    await loadTemperatureSeries(1, 2, ['meteofrance_arome_france_hd', 'ecmwf_ifs', 'ecmwf_ifs025'], 'surface');
    expect(paramsOf(fetchMock.mock.calls[1] as unknown[])).toMatchObject({
      hourly: 'temperature_2m', models: 'meteofrance_arome_france_hd,ecmwf_ifs,ecmwf_ifs025'
    });
  });
});
