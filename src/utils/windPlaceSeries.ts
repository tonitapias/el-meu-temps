// src/utils/windPlaceSeries.ts
// El vent, les ratxes o el jet d'un punt a cada hora de la barra del mapa de vent (utils/placeSeries.ts), en km/h.
import { loadPlaceSeries, type PlaceSeries } from './placeSeries';
import { JET_HPA, type WindColorMode } from './windField';

export const WIND_SERIES_VARIABLE: Record<WindColorMode, string> = {
  wind: 'wind_speed_10m',
  gusts: 'wind_gusts_10m',
  jet: `wind_speed_${JET_HPA}hPa`
};

export const loadWindSeries = (lat: number, lon: number, domains: string[], mode: WindColorMode): Promise<PlaceSeries> =>
  loadPlaceSeries(lat, lon, domains, WIND_SERIES_VARIABLE[mode], { wind_speed_unit: 'kmh' });
