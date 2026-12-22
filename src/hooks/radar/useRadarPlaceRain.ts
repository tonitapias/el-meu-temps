// src/hooks/radar/useRadarPlaceRain.ts
// La pluja o la neu d'un punt (useMapPoint) a cada imatge de la barra del radar (mesurada i projectada): se'n llegeix el
// píxel a la tessel·la de valors de cada hora (radarValueTileUrl), que no és la que dibuixa el mapa: pesa unes cinc vegades
// menys (8 KB en lloc de 42) i porta la intensitat exacta i si és neu.
import { useEffect, useReducer } from 'react';
import type { RadarTimeline } from '../../utils/radarTimeline';
import { dbzToMmPerHour, echoOfPixel, fetchTilePixel, lonLatToTile, radarValueTileUrl } from '../../utils/radarSampling';

export interface PlaceRain {
  /** Reflectivitat al lloc; 0 si no hi ha eco. */
  dbz: number;
  mmPerHour: number;
  /** El radar la dona per neu (echoOfPixel). */
  snow: boolean;
}

/** A 40° de latitud, uns 470 m per píxel: més fi que el radar. RainViewer no passa d'aquí. */
const PLACE_ZOOM = 7;
const PARALLEL_READS = 4;
const MAX_REMEMBERED = 120;

// Per adreça de tessel·la i píxel: en arribar una imatge nova, només es llegeixen les que falten.
const remembered = new Map<string, PlaceRain>();
const remember = (key: string, value: PlaceRain) => {
  remembered.set(key, value);
  while (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
};

const readsFor = (timeline: RadarTimeline | null, lat: number, lon: number) => {
  if (!timeline) return [];
  const tile = lonLatToTile(lon, lat, PLACE_ZOOM);
  return timeline.frames.map((f) => {
    const url = radarValueTileUrl(timeline.host, f.path, tile, f.query);
    return { url, tile, key: `${url}|${tile.px},${tile.py}` };
  });
};

/**
 * Una entrada per imatge de la línia temporal, en el mateix ordre: null mentre no s'ha llegit o si no s'ha pogut llegir
 * (no vol dir que no hi plogui). Primer l'hora d'ara i la projecció, i després enrere.
 */
export function useRadarPlaceRain(timeline: RadarTimeline | null, lat: number, lon: number): ReadonlyArray<PlaceRain | null> {
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!timeline) return;
    let cancelled = false;
    const reads = readsFor(timeline, lat, lon);
    const from = Math.max(0, timeline.nowIndex);
    const queue = [...reads.slice(from), ...reads.slice(0, from).reverse()].filter(({ key }) => !remembered.has(key))
      .map((read) => ({ ...read, retry: true }));
    const next = async (): Promise<void> => {
      const read = queue.shift();
      if (!read || cancelled) return;
      const pixel = await fetchTilePixel(read.url, read.tile.px, read.tile.py);
      const echo = pixel && echoOfPixel(timeline.host, pixel);
      if (echo) {
        remember(read.key, { ...echo, mmPerHour: dbzToMmPerHour(echo.dbz) });
        if (!cancelled) refresh();
      } else if (read.retry) {
        // Amb la connexió plena (el mapa baixa les seves), una pot caducar: un altre intent, després de les altres.
        queue.push({ ...read, retry: false });
      }
      return next();
    };
    for (let i = 0; i < PARALLEL_READS; i++) void next();
    return () => { cancelled = true; };
  }, [timeline, lat, lon]);

  return readsFor(timeline, lat, lon).map(({ key }) => remembered.get(key) ?? null);
}
