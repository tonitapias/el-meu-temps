// src/hooks/radar/useForecastTimeline.ts
// Les hores de les barres de previsió: la del mapa de vent i les de la temperatura i la pluja del radar. Totes van d'ara fins a
// l'última hora de l'ECMWF de 0,25° de 3 en 3 h, uns sis dies. Fins que se sap, o si no es pot saber, només l'hora d'ara.
import { useEffect, useMemo, useState } from 'react';
import type { TempLevel } from '../../utils/surfaceTemperature';
import { temperatureTimelineSteps } from '../../utils/temperatureForecast';
import { rainTimelineSteps } from '../../utils/rainForecast';
import { lastThreeHourlySec, windTimelineSteps } from '../../utils/windField';
import { loadSpatialLatest } from './spatialLatest';

const GLOBAL_DOMAIN = 'ecmwf_ifs025';

function useLastForecastHour(enabled: boolean): number | null {
  const [lastValidSec, setLastValidSec] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadSpatialLatest(GLOBAL_DOMAIN)
      .then((meta) => {
        const last = lastThreeHourlySec(meta.valid_times);
        if (!cancelled && last !== null) setLastValidSec(last);
      })
      .catch((e) => console.warn("[Barra de previsió] No s'han pogut saber les hores:", e));
    return () => { cancelled = true; };
  }, [enabled]);
  return lastValidSec;
}

export function useWindTimeline(enabled: boolean, nowSec: number): number[] {
  const lastValidSec = useLastForecastHour(enabled);
  return useMemo(() => windTimelineSteps(nowSec, lastValidSec ?? nowSec), [nowSec, lastValidSec]);
}

const FINE_GLOBAL_DOMAIN = 'ecmwf_ifs';
const NO_TIMES: ReadonlyArray<string> = [];

export function useRainTimeline(enabled: boolean, nowSec: number): number[] {
  const [times, setTimes] = useState<{ fine: ReadonlyArray<string>; coarse: ReadonlyArray<string> }>({ fine: NO_TIMES, coarse: NO_TIMES });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // Sense el de 9 km, de tres en tres hores des del principi.
    Promise.all([loadSpatialLatest(FINE_GLOBAL_DOMAIN).then((meta) => meta.valid_times, () => NO_TIMES), loadSpatialLatest(GLOBAL_DOMAIN)])
      .then(([fine, coarse]) => { if (!cancelled) setTimes({ fine, coarse: coarse.valid_times }); })
      .catch((e) => console.warn("[Barra de previsió] No s'han pogut saber les hores:", e));
    return () => { cancelled = true; };
  }, [enabled]);
  return useMemo(() => rainTimelineSteps(nowSec, times.fine, times.coarse), [nowSec, times]);
}

export function useTemperatureTimeline(enabled: boolean, nowSec: number, level: TempLevel): number[] {
  const lastValidSec = useLastForecastHour(enabled);
  return useMemo(() => temperatureTimelineSteps(level, nowSec, lastValidSec ?? nowSec), [level, nowSec, lastValidSec]);
}
