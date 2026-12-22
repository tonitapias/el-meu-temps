// src/hooks/radar/useWindPlaceSeries.ts
// El vent d'un punt (useMapPoint) a cada pas de la barra de previsió (utils/windPlaceSeries.ts).
import { useEffect, useMemo, useState } from 'react';
import { API_RETRY_DELAYS_MS } from '../../constants/apiConfig';
import type { WindColorMode } from '../../utils/windField';
import { loadWindSeries, windAtSteps, type WindPlaceSeries } from '../../utils/windPlaceSeries';
import type { WindChain } from './useWindField';

/**
 * Km/h a cada pas, o null si cap model no en té. Null sencer mentre no se sap amb quins models pinta el mapa, mentre es
 * llegeix i si no s'ha pogut llegir: la barra funciona igual, sense colors.
 */
export function useWindPlaceSeries(
  chain: WindChain | null, lat: number, lon: number, mode: WindColorMode, steps: ReadonlyArray<number>
): ReadonlyArray<number | null> | null {
  const [loaded, setLoaded] = useState<{ key: string; series: WindPlaceSeries } | null>(null);
  const domains = chain?.domains.join(',') ?? '';
  const from = chain?.from ?? null;
  const key = `${domains}|${mode}|${lat}|${lon}`;

  useEffect(() => {
    if (!domains) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (attempt: number) => {
      loadWindSeries(lat, lon, domains.split(','), mode)
        .then((series) => { if (!cancelled) setLoaded({ key, series }); })
        .catch((e) => {
          if (cancelled) return;
          if (attempt < API_RETRY_DELAYS_MS.length) timer = setTimeout(() => read(attempt + 1), API_RETRY_DELAYS_MS[attempt]);
          else console.warn('[Vent] Sense la sèrie del lloc:', e);
        });
    };
    read(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [domains, mode, lat, lon, key]);

  return useMemo(() => (loaded?.key === key ? windAtSteps(loaded.series, steps, from) : null), [loaded, key, steps, from]);
}
