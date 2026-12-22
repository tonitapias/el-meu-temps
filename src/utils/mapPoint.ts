// src/utils/mapPoint.ts
// El punt del mapa que llegeix la barra de temps: el del mig de la pantalla, on hi ha el punt blau.
import { wrapLon } from './windField';

export interface MapPoint {
  lat: number;
  lon: number;
  /** El centre és el lloc consultat (el mapa no s'ha mogut, o hi ha tornat). */
  atPlace: boolean;
}

/** Píxels entre el centre i el lloc consultat per sota dels quals són el mateix punt: tocant el mapa, sovint es mou una mica. */
const SAME_POINT_PX = 4;
/** Més amunt no hi ha tessel·les de radar (projecció Web Mercator). */
const MAX_TILE_LAT = 85;
// Uns 100 m: prou fi per als models i el radar, i un altre moviment petit no torna a demanar les dades.
const round = (v: number) => Math.round(v * 1000) / 1000;

export function mapPointFor(center: { lat: number; lng: number }, zoom: number, place: { lat: number; lon: number }): MapPoint {
  const lon = wrapLon(center.lng);
  const degPerPx = 360 / (512 * 2 ** zoom);
  const dx = wrapLon(lon - place.lon) / degPerPx;
  const dy = (center.lat - place.lat) / (degPerPx * Math.cos((place.lat * Math.PI) / 180));
  if (Math.hypot(dx, dy) <= SAME_POINT_PX) return { ...place, atPlace: true };
  return { lat: round(Math.max(-MAX_TILE_LAT, Math.min(MAX_TILE_LAT, center.lat))), lon: round(lon), atPlace: false };
}
