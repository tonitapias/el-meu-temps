// src/hooks/radar/useColdCores.ts
// Nuclis freds damunt de la Temperatura a 500 hPa: a cada embossament d'aire fred, la temperatura del centre a
// 500 hPa («-31°»), a la mateixa hora del model que els colors (utils/coldCores.ts).
//
// Com les isobares (useIsobars): es llegeix del fitxer .om de l'ECMWF la zona que es veu, amb marge (els blocs ja
// llegits per pintar la temperatura no es tornen a baixar), un worker hi busca els nuclis i el mapa en rep uns pocs
// punts. Moure el mapa o fer zoom no recalcula res: quins números surten a cada zoom ho diu l'estil. Només es torna a
// buscar en sortir de la zona, en acostar-s'hi molt o en canviar l'hora del model; mentrestant queden els anteriors.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Map, GeoJSONSource } from 'mapbox-gl';
import { nearestValidTime, spatialFileUrl, type SpatialLatest } from '../../utils/surfaceTemperature';
import { coverBoundsFor, needsNewCover, readBoundsFor, type Bounds } from '../../utils/isobars';
import {
  COLD_CORE_COLORS,
  COLD_CORE_DOMAIN,
  COLD_CORE_SORT,
  COLD_CORE_VARIABLE,
  coldCoreText,
  type ColdCoreCollection
} from '../../utils/coldCores';
import type { WeatherUnit } from '../../utils/formatters';
import type { ColdCoreJob, ColdCoreResult } from '../../workers/coldCores.worker';
import { loadSpatialLatest } from './spatialLatest';
import { loadEcmwfGridReader, readEcmwfZone, type EcmwfGridReader } from './ecmwfGridReader';
import { ISOBAR_CENTRE_LAYER_ID } from './useIsobars';

// --- Worker: un per pàgina, creat el primer cop que cal ---
let worker: Worker | null = null;
let nextJobId = 1;
const pendingJobs = new globalThis.Map<number, (r: ColdCoreResult) => void>();
const runJob = (job: Omit<ColdCoreJob, 'id'>): Promise<ColdCoreResult> => {
  if (!worker) {
    const w = new Worker(new URL('../../workers/coldCores.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<ColdCoreResult>) => {
      const done = pendingJobs.get(e.data.id);
      pendingJobs.delete(e.data.id);
      done?.(e.data);
    };
    w.onerror = (e) => {
      pendingJobs.forEach((done, id) => done({ id, ok: false, error: e.message || 'worker' }));
      pendingJobs.clear();
      w.terminate();
      worker = null;
    };
    worker = w;
  }
  const id = nextJobId++;
  return new Promise((resolve) => {
    pendingJobs.set(id, resolve);
    worker!.postMessage({ ...job, id } satisfies ColdCoreJob, [job.grid.values.buffer]);
  });
};

// --- Nuclis ja trobats, per hora i zona: l'animació va i ve entre dues hores del model. Són pocs punts. ---
const MAX_CACHED = 6;
const found = new globalThis.Map<string, ColdCoreCollection>();
const remember = (key: string, fc: ColdCoreCollection) => {
  found.set(key, fc);
  for (const k of found.keys()) {
    if (found.size <= MAX_CACHED) break;
    found.delete(k);
  }
};

const SOURCE_ID = 'cold-cores-src';
export const COLD_CORE_LAYER_ID = 'cold-cores-label';

interface Cover {
  bounds: Bounds;
  read: Bounds;
}

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  /** Amb la Temperatura de fons a 500 hPa. */
  enabled: boolean;
  /** Fotograma del radar que es veu (segons); null abans de tenir-ne: llavors, ara. */
  frameTimestamp: number | null;
  /** Unitat de l'app (°C o °F). */
  unit: WeatherUnit;
}

const boundsOf = (map: Map): Bounds | null => {
  const b = map.getBounds();
  return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
};

/** Torna true mentre l'hora que es demana encara no és al mapa (la previsió a 6 dies s'hi espera en reproduir). */
export function useColdCores({ mapRef, styleReadyRef, webglKey, enabled, frameTimestamp, unit }: Params): boolean {
  const [latest, setLatest] = useState<{ meta: SpatialLatest; loadedSec: number } | null>(null);
  const [cover, setCover] = useState<Cover | null>(null);
  // L'última hora i zona que ja és al mapa, o que no s'ha pogut buscar.
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const libRef = useRef<EcmwfGridReader | null>(null);
  const coverRef = useRef<Cover | null>(null);
  const unitRef = useRef(unit);
  useEffect(() => { unitRef.current = unit; }, [unit]);

  // La mateixa hora del model que la temperatura (useSurfaceTemperature): la més propera al fotograma.
  const valid = latest ? nearestValidTime(latest.meta.valid_times, frameTimestamp ?? latest.loadedSec) : null;
  const wantedKey = enabled && valid && cover ? `${valid}|${cover.read.join(',')}` : null;

  // 1. Lector i hores del model, només amb la capa activa.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([loadEcmwfGridReader(), loadSpatialLatest(COLD_CORE_DOMAIN)])
      .then(([lib, meta]) => {
        if (cancelled) return;
        libRef.current = lib;
        setLatest({ meta, loadedSec: Date.now() / 1000 });
      })
      .catch((e) => console.warn("[Nuclis freds] No s'han pogut carregar:", e));
    return () => { cancelled = true; };
  }, [enabled]);

  // 2. Zona on es busquen: la vista amb marge, com les isobares.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !latest || !map) return;
    const sync = () => {
      const view = boundsOf(map);
      if (!view) return;
      if (!needsNewCover(coverRef.current?.bounds ?? null, view)) return;
      const bounds = coverBoundsFor(view);
      const next: Cover = { bounds, read: readBoundsFor(bounds) };
      coverRef.current = next;
      setCover(next);
    };
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [enabled, latest, mapRef, webglKey]);

  // 3. Hora + zona → nuclis (de la memòria o del worker) → mapa. Mentre es busquen els nous, queden els anteriors.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!wantedKey || !valid || !cover || !map || !lib || !latest) return;
    const key = wantedKey;

    const apply = (fc: ColdCoreCollection): boolean => {
      if (!styleReadyRef.current) return false;
      try {
        if (!map.getSource(SOURCE_ID)) addLayers(map, fc, unitRef.current);
        else (map.getSource(SOURCE_ID) as GeoJSONSource).setData(fc as unknown as Parameters<GeoJSONSource['setData']>[0]);
      } catch (e) {
        console.warn('[Nuclis freds] Error posant-los al mapa:', e);
      }
      setDoneKey(key);
      return true;
    };
    // Amb el mapa encara carregant l'estil, s'espera que estigui a punt.
    let waiting: ColdCoreCollection | null = null;
    const onIdle = () => {
      if (waiting && apply(waiting)) {
        waiting = null;
        map.off('idle', onIdle);
      }
    };
    const show = (fc: ColdCoreCollection) => {
      if (apply(fc)) return;
      waiting = fc;
      map.on('idle', onIdle);
    };

    const cached = found.get(key);
    if (cached) {
      show(cached);
      return () => { map.off('idle', onIdle); };
    }

    const controller = new AbortController();
    let cancelled = false;
    const url = spatialFileUrl(COLD_CORE_DOMAIN, latest.meta.reference_time, valid);
    readEcmwfZone(lib, url, COLD_CORE_VARIABLE, cover.read, controller.signal)
      .then((grid) => runJob({ grid, inner: cover.bounds }))
      .then((result) => {
        if (!result.ok) throw new Error(result.error);
        remember(key, result.fc);
        if (!cancelled) show(result.fc);
      })
      .catch((e) => {
        if (cancelled || controller.signal.aborted) return;
        console.warn("[Nuclis freds] No s'han pogut buscar:", e);
        setDoneKey(key);
      });
    return () => {
      cancelled = true;
      controller.abort();
      map.off('idle', onIdle);
    };
  }, [wantedKey, valid, cover, latest, mapRef, styleReadyRef]);

  // 4. Unitat de l'app.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !map.getLayer(COLD_CORE_LAYER_ID)) return;
    try {
      map.setLayoutProperty(COLD_CORE_LAYER_ID, 'text-field', coldCoreText(unit) as unknown as string);
    } catch (e) {
      console.warn('[Nuclis freds] Error canviant la unitat:', e);
    }
  }, [enabled, unit, mapRef]);

  // 5. En apagar la capa (o amb un mapa nou, després de perdre el context WebGL): fora del mapa i a començar de nou.
  useEffect(() => {
    if (!enabled) return;
    const map = mapRef.current;
    return () => {
      if (map) removeLayers(map);
      coverRef.current = null;
      setCover(null);
      setDoneKey(null);
    };
  }, [enabled, webglKey, mapRef]);

  return enabled && (wantedKey === null || doneKey !== wantedKey);
}

function addLayers(map: Map, fc: ColdCoreCollection, unit: WeatherUnit) {
  map.addSource(SOURCE_ID, { type: 'geojson', data: fc } as unknown as Parameters<Map['addSource']>[1]);
  // Al capdamunt, per sobre dels noms de lloc, però sota les lletres de les isobares: es col·loca després de la B i,
  // si hi xoca, se n'aparta (a sota, a sobre o al costat).
  const before = map.getLayer(ISOBAR_CENTRE_LAYER_ID) ? ISOBAR_CENTRE_LAYER_ID : undefined;
  map.addLayer({
    id: COLD_CORE_LAYER_ID,
    type: 'symbol',
    source: SOURCE_ID,
    layout: {
      'text-field': coldCoreText(unit) as unknown as string,
      'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
      'text-size': 17,
      'text-padding': 4,
      'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
      'text-radial-offset': 1.5,
      'symbol-sort-key': COLD_CORE_SORT as unknown as number
    },
    paint: {
      'text-color': COLD_CORE_COLORS.text,
      'text-halo-color': COLD_CORE_COLORS.halo,
      'text-halo-width': 2
    }
  }, before);
}

function removeLayers(map: Map) {
  // Un mapa ja destruït (pèrdua de context WebGL, o el doble muntatge del mode estricte en desenvolupament) no té estil.
  if (!(map as unknown as { style?: unknown }).style) return;
  try {
    if (map.getLayer(COLD_CORE_LAYER_ID)) map.removeLayer(COLD_CORE_LAYER_ID);
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  } catch (e) {
    console.warn('[Nuclis freds] Error traient la capa:', e);
  }
}
