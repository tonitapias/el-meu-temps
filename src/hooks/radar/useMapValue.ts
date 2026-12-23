// src/hooks/radar/useMapValue.ts
// El valor que el mapa pinta al punt de la barra de previsió, a l'hora que es veu: passa davant del de la sèrie del lloc
// (usePlaceSeries), que és de la cel·la més propera i no interpola com el mapa. Llegir-lo és instantani.
import { useEffect, useState } from 'react';
import type { MapProbeSample, MapProbeValue } from '../../utils/mapProbe';

/** `key`: què es veu al mapa (hora, model, nivell...); null mentre es llegeix, i llavors no se'n diu cap valor. */
export function useMapValue(
  key: string | null, sampleAt: (lat: number, lon: number) => Promise<MapProbeSample>, lat: number, lon: number
): MapProbeValue | null {
  const fullKey = key === null ? null : `${key}|${lat}|${lon}`;
  const [read, setRead] = useState<{ key: string; value: MapProbeValue } | null>(null);
  useEffect(() => {
    if (!fullKey) return;
    let cancelled = false;
    sampleAt(lat, lon).then((value) => { if (!cancelled && value) setRead({ key: fullKey, value }); });
    return () => { cancelled = true; };
  }, [fullKey, sampleAt, lat, lon]);
  return read && read.key === fullKey ? read.value : null;
}
