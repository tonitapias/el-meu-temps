// src/hooks/radar/spatialLatest.ts
// Hores disponibles de l'última passada d'un model al dipòsit espacial d'Open-Meteo (latest.json). Les capes que en
// llegeixen fitxers .om (temperatura en superfície, isobares) comparteixen aquesta memòria: el mateix model no es
// demana dues vegades.
import { SpatialLatestSchema, spatialLatestUrl, type SpatialLatest } from '../../utils/surfaceTemperature';

// 10 minuts de memòria: una passada nova surt cada hora o tres.
const LATEST_TTL_MS = 10 * 60 * 1000;
const latestCache = new globalThis.Map<string, { at: number; promise: Promise<SpatialLatest> }>();

export const loadSpatialLatest = (domain: string): Promise<SpatialLatest> => {
  const hit = latestCache.get(domain);
  if (hit && Date.now() - hit.at < LATEST_TTL_MS) return hit.promise;
  const promise = fetch(spatialLatestUrl(domain))
    .then((r) => {
      if (!r.ok) throw new Error(`latest.json ${domain}: ${r.status}`);
      return r.json();
    })
    .then((json) => SpatialLatestSchema.parse(json));
  latestCache.set(domain, { at: Date.now(), promise });
  promise.catch(() => latestCache.delete(domain));
  return promise;
};
