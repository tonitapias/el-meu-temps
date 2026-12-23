// src/utils/placeSeries.ts
// Una variable d'un punt a cada hora de la barra de previsió (el vent, la temperatura): la sèrie de l'API d'Open-Meteo
// dels mateixos models que pinta el mapa, en una sola petició. Llegir-la dels fitxers del mapa voldria dir obrir-ne un per
// hora (uns 78).
import * as z from 'zod/mini';
import { API_FORECAST_DAYS, API_FORECAST_TIMEOUT, OPEN_METEO_FORECAST_URL } from '../constants/apiConfig';
import { fetchWithTimeout } from './networkUtils';

/** Models del mapa que a l'API tenen un altre nom que al dipòsit de fitxers. */
const API_NAME: Partial<Record<string, string>> = {
  meteofrance_arome_france0025: 'meteofrance_arome_france',
  ncep_gfs025: 'gfs025',
  metno_nordic_pp: 'metno_nordic',
  cmc_gem_hrdps: 'gem_hrdps_continental'
};
export const apiModelOf = (domain: string): string => API_NAME[domain] ?? domain;

export interface PlaceSeries {
  /** Domini de cada model, del més fi al global. */
  domains: string[];
  /** Per domini: hora (segons Unix) → valor. */
  byDomain: Record<string, Map<number, number>>;
}

const ResponseSchema = z.object({ hourly: z.record(z.string(), z.array(z.nullable(z.number()))) });

/**
 * Llegeix la resposta de l'API. Un model que no cobreix el lloc no hi surt; si només en queda un (sempre el global, l'últim
 * de la llista), la variable va sense el nom del model, encara que se n'hagin demanat uns quants.
 */
export function parsePlaceSeries(json: unknown, domains: string[], variable: string): PlaceSeries {
  const { hourly } = ResponseSchema.parse(json);
  const times = hourly.time ?? [];
  const byDomain: PlaceSeries['byDomain'] = {};
  for (const domain of domains) {
    const values = hourly[`${variable}_${apiModelOf(domain)}`]
      ?? (domain === domains[domains.length - 1] ? hourly[variable] : undefined);
    const series = new Map<number, number>();
    values?.forEach((v, i) => {
      const t = times[i];
      if (v !== null && t !== null && t !== undefined) series.set(t, v);
    });
    byDomain[domain] = series;
  }
  return { domains, byDomain };
}

/**
 * El valor a cada hora de la barra amb la regla del mapa: el model que pinta els colors i, on ja no arriba, el següent més
 * gruixut. null: cap no en té.
 */
export function seriesAtSteps(series: PlaceSeries, steps: ReadonlyArray<number>, fromDomain: string | null): Array<number | null> {
  const from = Math.max(0, fromDomain ? series.domains.indexOf(fromDomain) : 0);
  const chain = series.domains.slice(from).map((d) => series.byDomain[d]);
  return steps.map((sec) => {
    for (const values of chain) {
      const v = values?.get(sec);
      if (v !== undefined) return v;
    }
    return null;
  });
}

const KEEP_MS = 30 * 60_000;
const MAX_KEPT = 6;
const kept = new Map<string, { at: number; series: Promise<PlaceSeries> }>();

/** cell_selection=nearest: la cel·la del punt, com el mapa (de fàbrica l'API en tria una de terra i d'alçada semblant). */
export function loadPlaceSeries(lat: number, lon: number, domains: string[], variable: string, extra: Record<string, string> = {}): Promise<PlaceSeries> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: variable,
    models: domains.map(apiModelOf).join(','),
    timeformat: 'unixtime',
    cell_selection: 'nearest',
    forecast_days: API_FORECAST_DAYS,
    ...extra
  });
  const url = `${OPEN_METEO_FORECAST_URL}?${params.toString()}`;
  const hit = kept.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.series;
  const series = fetchWithTimeout(url, API_FORECAST_TIMEOUT).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parsePlaceSeries(await response.json(), domains, variable);
  });
  kept.set(url, { at: Date.now(), series });
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string);
  series.catch(() => { if (kept.get(url)?.series === series) kept.delete(url); });
  return series;
}
