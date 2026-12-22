// src/hooks/radar/useMapPoint.ts
// El punt que llegeix la barra de temps (utils/mapPoint.ts): segueix el centre del mapa quan es mou.
import { useEffect, useState, type MutableRefObject } from 'react';
import type { Map } from 'mapbox-gl';
import { mapPointFor, type MapPoint } from '../../utils/mapPoint';

/** Quiet aquesta estona, el mapa ja no es mou: cada punt nou són una vintena de tessel·les o una petició a Open-Meteo. */
const SETTLE_MS = 300;

export function useMapPoint(mapRef: MutableRefObject<Map | null>, webglKey: number, lat: number, lon: number): MapPoint {
  const [read, setRead] = useState<{ place: string; point: MapPoint } | null>(null);
  const place = `${lat}|${lon}`;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hold = () => clearTimeout(timer);
    const settle = () => {
      hold();
      timer = setTimeout(() => {
        const point = mapPointFor(map.getCenter(), map.getZoom(), { lat, lon });
        setRead((prev) => (prev?.place === place && prev.point.lat === point.lat && prev.point.lon === point.lon ? prev : { place, point }));
      }, SETTLE_MS);
    };
    // També en crear el mapa: després d'una pèrdua de context WebGL torna a començar al lloc consultat.
    settle();
    map.on('movestart', hold);
    map.on('moveend', settle);
    return () => {
      hold();
      map.off('movestart', hold);
      map.off('moveend', settle);
    };
  }, [mapRef, webglKey, lat, lon, place]);

  return read?.place === place ? read.point : { lat, lon, atPlace: true };
}
