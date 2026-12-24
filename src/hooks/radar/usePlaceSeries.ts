// src/hooks/radar/usePlaceSeries.ts
// Una variable d'un punt (useMapPoint) a cada pas de la barra de previsió: el vent (useWindPlaceSeries), la temperatura
// (useTemperaturePlaceSeries) o la pluja prevista (useRainPlaceSeries). Vegeu utils/placeSeries.ts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { API_RETRY_DELAYS_MS } from '../../constants/apiConfig';
import { seriesAtSteps, type PlaceSeries } from '../../utils/placeSeries';
import { loadRainSeries } from '../../utils/rainForecast';
import type { TempLevel } from '../../utils/surfaceTemperature';
import { loadTemperatureSeries } from '../../utils/temperatureForecast';
import type { WindColorMode } from '../../utils/windField';
import { loadWindSeries } from '../../utils/windPlaceSeries';

/** Models dels colors del mapa, del més fi al global, i el que hi toca amb el zoom d'ara. */
export interface ModelChain { domains: string[]; from: string }

type Load = (lat: number, lon: number, domains: string[]) => Promise<PlaceSeries>;

/**
 * El valor a cada pas, o null si cap model no en té. Null sencer mentre no se sap amb quins models pinta el mapa, mentre es
 * llegeix i si no s'ha pogut llegir: la barra funciona igual, sense colors.
 */
function usePlaceSeries(chain: ModelChain | null, lat: number, lon: number, steps: ReadonlyArray<number>, load: Load): ReadonlyArray<number | null> | null {
  const domains = chain?.domains.join(',') ?? '';
  const from = chain?.from ?? null;
  const request = useMemo(() => (domains ? () => load(lat, lon, domains.split(',')) : null), [domains, lat, lon, load]);
  const [loaded, setLoaded] = useState<{ request: typeof request; series: PlaceSeries } | null>(null);

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (attempt: number) => {
      request()
        .then((series) => { if (!cancelled) setLoaded({ request, series }); })
        .catch((e) => {
          if (cancelled) return;
          if (attempt < API_RETRY_DELAYS_MS.length) timer = setTimeout(() => read(attempt + 1), API_RETRY_DELAYS_MS[attempt]);
          else console.warn('[Barra de previsió] Sense la sèrie del lloc:', e);
        });
    };
    read(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [request]);

  return useMemo(
    () => (loaded && loaded.request === request ? seriesAtSteps(loaded.series, steps, from) : null),
    [loaded, request, steps, from]
  );
}

/** Km/h a cada pas. */
export function useWindPlaceSeries(chain: ModelChain | null, lat: number, lon: number, mode: WindColorMode, steps: ReadonlyArray<number>) {
  const load = useCallback<Load>((la, lo, domains) => loadWindSeries(la, lo, domains, mode), [mode]);
  return usePlaceSeries(chain, lat, lon, steps, load);
}

/** Mm/h de pluja prevista a cada pas. */
export const useRainPlaceSeries = (chain: ModelChain | null, lat: number, lon: number, steps: ReadonlyArray<number>) =>
  usePlaceSeries(chain, lat, lon, steps, loadRainSeries);

/** °C a cada pas. */
export function useTemperaturePlaceSeries(chain: ModelChain | null, lat: number, lon: number, level: TempLevel, steps: ReadonlyArray<number>) {
  const load = useCallback<Load>((la, lo, domains) => loadTemperatureSeries(la, lo, domains, level), [level]);
  return usePlaceSeries(chain, lat, lon, steps, load);
}
