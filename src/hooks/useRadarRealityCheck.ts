// src/hooks/useRadarRealityCheck.ts
//
// Compara la precipitació que el model preveu ARA MATEIX amb el que el radar
// detecta realment a la mateixa ubicació. Reaprofita useRadarData()
// (cache de 5 min) i mostreja el píxel del lloc (i el seu voltant, per saber si
// és un ruixat aïllat) de la darrera tessel·la de LibreWXR via radarSampling.ts
// — no cal muntar cap mapa. Només LibreWXR, i no quan és encallat (vegeu
// useRadarSources). El valor és l'exacte (radarValueTileUrl), no el del color
// del mapa, que només en diu el mínim: l'avís deia «feble» amb pluja moderada.
// Si la darrera imatge veu pluja, també es llegeix el píxel de l'anterior: amb pluja a totes dues, la pluja és
// "confirmada" i la targeta d'Ara en canvia la icona (isRadarRainConfirmed, radarNowWeatherCode).
import { useEffect, useState } from 'react';
import { useRadarSources } from './useRadarData';
import { lonLatToTile, dbzToMmPerHour, echoOfPixel, fetchTilePixel, fetchTileSample, kmPerTilePixel, radarValueTileUrl, sampleZoomForHost, type TileSample } from '../utils/radarSampling';
import { MODEL_MM_H_THRESHOLD, RADAR_MM_H_THRESHOLD, RAIN_EXTENT_RADIUS_KM, isRadarRainConfirmed } from '../utils/radarReality';

type RadarSource = { host: string; radar?: { past: Array<{ path: string }> } };

// Píxel del punt (i la pluja del voltant) a la darrera imatge d'una font, al zoom que la font serveix (vegeu
// sampleZoomForHost). null = no s'ha pogut llegir (xarxa, CORS, error del servidor): no vol dir "sense pluja".
const sampleLatest = (source: RadarSource, lat: number, lon: number): Promise<TileSample | null> => {
  const frames = source.radar?.past;
  if (!frames?.length) return Promise.resolve(null);
  const zoom = sampleZoomForHost(source.host);
  const tile = lonLatToTile(lon, lat, zoom);
  const radiusPx = Math.round(RAIN_EXTENT_RADIUS_KM / kmPerTilePixel(lat, zoom));
  return fetchTileSample(radarValueTileUrl(source.host, frames[frames.length - 1].path, tile), tile.px, tile.py, radiusPx, RADAR_MM_H_THRESHOLD);
};

// null: el píxel no és de l'escala de valors, i no se sap (echoOfPixel).
const pixelMmPerHour = (host: string, pixel: [number, number, number, number]): { dbz: number | null; mmPerHour: number } | null => {
  const echo = echoOfPixel(host, pixel);
  return echo && { dbz: echo.dbz || null, mmPerHour: dbzToMmPerHour(echo.dbz) };
};

// La pluja (mm/h) al punt a la penúltima imatge; null si no n'hi ha o no s'ha pogut llegir.
const samplePreviousMmPerHour = async (source: RadarSource, lat: number, lon: number): Promise<number | null> => {
  const frames = source.radar?.past;
  if (!frames || frames.length < 2) return null;
  const tile = lonLatToTile(lon, lat, sampleZoomForHost(source.host));
  const pixel = await fetchTilePixel(radarValueTileUrl(source.host, frames[frames.length - 2].path, tile), tile.px, tile.py);
  return (pixel && pixelMmPerHour(source.host, pixel)?.mmPerHour) ?? null;
};

const REFRESH_MS = 5 * 60 * 1000; // Igual que useRadarData.ts CACHE_TTL.

export interface RadarRealityStatus {
  radarDbz: number | null;
  radarMmPerHour: number;
  /** Part del voltant (RAIN_EXTENT_RADIUS_KM) on el radar veu pluja; null sense lectura. */
  rainFraction: number | null;
  /** El radar veu la pluja de manera continuada (isRadarRainConfirmed), sigui quina sigui la previsió. */
  confirmed: boolean;
  /** El radar veu pluja al lloc (o la continua veient, si ja era confirmada) i la previsió no en porta ara. */
  hasDiscrepancy: boolean;
}

interface RadarSample {
  /** De quin lloc és la lectura ("lat,lon"): en canviar de lloc, la de l'anterior no val, ni per a la confirmació. */
  key: string | null;
  radarDbz: number | null;
  radarMmPerHour: number;
  rainFraction: number | null;
  confirmed: boolean;
}

const IDLE_SAMPLE: RadarSample = { key: null, radarDbz: null, radarMmPerHour: 0, rainFraction: null, confirmed: false };

export function useRadarRealityCheck(
  lat: number | undefined,
  lon: number | undefined,
  modelMmPerHourNow: number
): RadarRealityStatus {
  const { samplingData: radarData, fetchRadarData } = useRadarSources(lat, lon);
  const [sample, setSample] = useState<RadarSample>(IDLE_SAMPLE);

  // Refresc periòdic: useRadarData ja no torna a demanar dades si la cache
  // interna encara és vàlida, així que cridar-ho sovint és segur.
  useEffect(() => {
    fetchRadarData();
    const id = setInterval(() => fetchRadarData(), REFRESH_MS);
    return () => clearInterval(id);
  }, [fetchRadarData]);

  // [FIX] `setSample` es cridava síncronament dins del cos de l'efecte per al
  // camí "sense dades vàlides" — eslint-plugin-react-hooks ho marca com a
  // error (pot provocar un render en cascada). En lloc de reiniciar l'estat
  // aquí, derivem el valor efectiu més avall a partir de `hasValidInputs`;
  // `setSample` ara només es crida dins del callback asíncron de sota, el
  // patró correcte segons la pròpia regla.
  const pointKey = lat !== undefined && lon !== undefined ? `${lat},${lon}` : null;
  const hasValidInputs = pointKey !== null && !!radarData?.radar?.past?.length;

  useEffect(() => {
    if (lat === undefined || lon === undefined || !radarData?.radar?.past?.length) {
      return;
    }

    let cancelled = false;
    const key = `${lat},${lon}`;
    // Si la tessel·la de LibreWXR no es pot llegir (el 26-10-2026 en van
    // fallar per CORS), no hi ha avís: abans es llegia la de RainViewer amb els
    // colors de LibreWXR i donava avisos de pluja forta falsos.
    (async () => {
      const tileSample = await sampleLatest(radarData, lat, lon);
      if (cancelled) return;
      const reading = tileSample && pixelMmPerHour(radarData.host, tileSample.pixel);
      if (!tileSample || !reading) {
        setSample({ ...IDLE_SAMPLE, key });
        return;
      }
      const { dbz, mmPerHour } = reading;
      // La imatge anterior només cal per confirmar una pluja prou clara a la darrera.
      const previousMmPerHour = mmPerHour >= RADAR_MM_H_THRESHOLD ? await samplePreviousMmPerHour(radarData, lat, lon) : null;
      if (cancelled) return;
      setSample((prev) => ({
        key,
        radarDbz: dbz,
        radarMmPerHour: mmPerHour,
        rainFraction: tileSample.rainFraction,
        confirmed: isRadarRainConfirmed(prev.key === key && prev.confirmed, mmPerHour, previousMmPerHour),
      }));
    })();

    return () => { cancelled = true; };
  }, [radarData, lat, lon]);

  const effectiveSample = hasValidInputs && sample.key === pointKey ? sample : IDLE_SAMPLE;
  const radarSeesRain = effectiveSample.radarMmPerHour >= RADAR_MM_H_THRESHOLD || effectiveSample.confirmed;
  const hasDiscrepancy = radarSeesRain && modelMmPerHourNow < MODEL_MM_H_THRESHOLD;
  const { radarDbz, radarMmPerHour, rainFraction, confirmed } = effectiveSample;
  return { radarDbz, radarMmPerHour, rainFraction, confirmed, hasDiscrepancy };
}
