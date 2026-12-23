// src/hooks/radar/useIsotherms.ts
// Isotermes damunt de la Temperatura a 850 hPa: les línies de 0 i -5 °C (la neu) i la de 20 °C (la calor), amb el
// seu valor, a la mateixa hora del model que els colors (utils/isotherms.ts).
//
// Com les isobares (useIsobars) i els nuclis freds (useColdCores): es llegeix del fitxer .om de l'ECMWF la zona que
// es veu, amb marge (els blocs ja llegits per pintar la temperatura no es tornen a baixar), un worker hi traça les
// línies i el mapa en rep el GeoJSON. Moure el mapa no recalcula res; només es torna a traçar en sortir de la zona, en
// acostar-s'hi molt o en canviar l'hora del model, i mentrestant queden les anteriors.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Map, GeoJSONSource } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import { nearestValidTime, spatialFileUrl, type SpatialLatest } from '../../utils/surfaceTemperature';
import { chaikinIterationsForZoom, coverBoundsFor, needsNewCover, readBoundsFor, type Bounds } from '../../utils/isobars';
import {
  ISOTHERM_COLORS,
  ISOTHERM_DASH,
  ISOTHERM_DOMAIN,
  ISOTHERM_HALO_WIDTH,
  ISOTHERM_VARIABLE,
  ISOTHERM_WIDTH,
  isothermText,
  type IsothermCollection
} from '../../utils/isotherms';
import type { WeatherUnit } from '../../utils/formatters';
import type { IsothermJob, IsothermResult } from '../../workers/isotherms.worker';
import { loadSpatialLatest } from './spatialLatest';
import { loadEcmwfGridReader, readEcmwfZone, type EcmwfGridReader } from './ecmwfGridReader';
import { ISOBAR_HALO_LAYER_ID } from './useIsobars';

// --- Worker: un per pàgina, creat el primer cop que cal ---
let worker: Worker | null = null;
let nextJobId = 1;
const pendingJobs = new globalThis.Map<number, (r: IsothermResult) => void>();
const runJob = (job: Omit<IsothermJob, 'id'>): Promise<IsothermResult> => {
  if (!worker) {
    const w = new Worker(new URL('../../workers/isotherms.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<IsothermResult>) => {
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
    worker!.postMessage({ ...job, id } satisfies IsothermJob, [job.grid.values.buffer]);
  });
};

// --- Línies ja traçades, per hora i zona: l'animació va i ve entre dues hores del model. Són poques línies. ---
const MAX_CACHED = 6;
const traced = new globalThis.Map<string, IsothermCollection>();
const remember = (key: string, fc: IsothermCollection) => {
  traced.set(key, fc);
  for (const k of traced.keys()) {
    if (traced.size <= MAX_CACHED) break;
    traced.delete(k);
  }
};

const SOURCE_ID = 'isotherms-src';
const HALO_ID = 'isotherms-halo';
export const ISOTHERM_LINE_LAYER_ID = 'isotherms-line';
export const ISOTHERM_LABEL_LAYER_ID = 'isotherms-label';
const LINE_ID = ISOTHERM_LINE_LAYER_ID;
const LABEL_ID = ISOTHERM_LABEL_LAYER_ID;

interface Cover {
  bounds: Bounds;
  read: Bounds;
  iterations: number;
}

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  /** Amb la Temperatura de fons a 850 hPa. */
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
export function useIsotherms({ mapRef, styleReadyRef, webglKey, enabled, frameTimestamp, unit }: Params): boolean {
  const [latest, setLatest] = useState<{ meta: SpatialLatest; loadedSec: number } | null>(null);
  const [cover, setCover] = useState<Cover | null>(null);
  // L'última hora i zona que ja és al mapa, o que no s'ha pogut traçar.
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const libRef = useRef<EcmwfGridReader | null>(null);
  const coverRef = useRef<Cover | null>(null);
  const unitRef = useRef(unit);
  useEffect(() => { unitRef.current = unit; }, [unit]);

  // La mateixa hora del model que la temperatura (useSurfaceTemperature): la més propera al fotograma.
  const valid = latest ? nearestValidTime(latest.meta.valid_times, frameTimestamp ?? latest.loadedSec) : null;
  const wantedKey = enabled && valid && cover ? `${valid}|${cover.read.join(',')}|${cover.iterations}` : null;

  // 1. Lector i hores del model, només amb la capa activa.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([loadEcmwfGridReader(), loadSpatialLatest(ISOTHERM_DOMAIN)])
      .then(([lib, meta]) => {
        if (cancelled) return;
        libRef.current = lib;
        setLatest({ meta, loadedSec: Date.now() / 1000 });
      })
      .catch((e) => console.warn("[Isotermes] No s'han pogut carregar:", e));
    return () => { cancelled = true; };
  }, [enabled]);

  // 2. Zona que es traça: la vista amb marge, com les isobares, i arrodonida per a un zoom més a prop.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !latest || !map) return;
    const sync = () => {
      const view = boundsOf(map);
      if (!view) return;
      if (!needsNewCover(coverRef.current?.bounds ?? null, view)) return;
      const bounds = coverBoundsFor(view);
      const next: Cover = { bounds, read: readBoundsFor(bounds), iterations: chaikinIterationsForZoom(map.getZoom() + 1) };
      coverRef.current = next;
      setCover(next);
    };
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [enabled, latest, mapRef, webglKey]);

  // 3. Hora + zona → línies (de la memòria o del worker) → mapa. Mentre es tracen les noves, queden les anteriors.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!wantedKey || !valid || !cover || !map || !lib || !latest) return;
    const key = wantedKey;

    const apply = (fc: IsothermCollection): boolean => {
      if (!styleReadyRef.current) return false;
      try {
        if (!map.getSource(SOURCE_ID)) addLayers(map, fc, unitRef.current);
        else (map.getSource(SOURCE_ID) as GeoJSONSource).setData(fc as unknown as Parameters<GeoJSONSource['setData']>[0]);
      } catch (e) {
        console.warn('[Isotermes] Error posant-les al mapa:', e);
      }
      setDoneKey(key);
      return true;
    };
    // Amb el mapa encara carregant l'estil, s'espera que estigui a punt.
    let waiting: IsothermCollection | null = null;
    const onIdle = () => {
      if (waiting && apply(waiting)) {
        waiting = null;
        map.off('idle', onIdle);
      }
    };
    const show = (fc: IsothermCollection) => {
      if (apply(fc)) return;
      waiting = fc;
      map.on('idle', onIdle);
    };

    const cached = traced.get(key);
    if (cached) {
      show(cached);
      return () => { map.off('idle', onIdle); };
    }

    const controller = new AbortController();
    let cancelled = false;
    const url = spatialFileUrl(ISOTHERM_DOMAIN, latest.meta.reference_time, valid);
    readEcmwfZone(lib, url, ISOTHERM_VARIABLE, cover.read, controller.signal)
      .then((grid) => runJob({ grid, iterations: cover.iterations }))
      .then((result) => {
        if (!result.ok) throw new Error(result.error);
        remember(key, result.fc);
        if (!cancelled) show(result.fc);
      })
      .catch((e) => {
        if (cancelled || controller.signal.aborted) return;
        console.warn("[Isotermes] No s'han pogut traçar:", e);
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
    if (!enabled || !map || !map.getLayer(LABEL_ID)) return;
    try {
      map.setLayoutProperty(LABEL_ID, 'text-field', isothermText(unit) as unknown as string);
    } catch (e) {
      console.warn('[Isotermes] Error canviant la unitat:', e);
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

function addLayers(map: Map, fc: IsothermCollection, unit: WeatherUnit) {
  map.addSource(SOURCE_ID, {
    type: 'geojson',
    data: fc,
    // Les línies ja venen arrodonides: més enllà del zoom 10 només cal ampliar les rajoles.
    maxzoom: 10,
    buffer: 64
  } as unknown as Parameters<Map['addSource']>[1]);
  // Per sobre del radar i sota els llamps i els noms; si hi ha isobares, a sota seu.
  const before = map.getLayer(ISOBAR_HALO_LAYER_ID) ? ISOBAR_HALO_LAYER_ID : Z_LAYERS.PIS_5B_LIGHTNING;
  map.addLayer({
    id: HALO_ID,
    type: 'line',
    source: SOURCE_ID,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ISOTHERM_COLORS.halo,
      'line-width': ISOTHERM_HALO_WIDTH as unknown as number,
      'line-blur': 1
    }
  }, before);
  map.addLayer({
    id: LINE_ID,
    type: 'line',
    source: SOURCE_ID,
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': ISOTHERM_COLORS.line,
      'line-width': ISOTHERM_WIDTH as unknown as number,
      'line-dasharray': ISOTHERM_DASH
    }
  }, before);
  map.addLayer({
    id: LABEL_ID,
    type: 'symbol',
    source: SOURCE_ID,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 260,
      'text-field': isothermText(unit) as unknown as string,
      'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
      'text-size': 12.5,
      'text-max-angle': 40,
      'text-padding': 2,
      'text-keep-upright': true
    },
    paint: {
      'text-color': ISOTHERM_COLORS.text,
      'text-halo-color': ISOTHERM_COLORS.textHalo,
      'text-halo-width': 1.8
    }
  }, before);
}

function removeLayers(map: Map) {
  // Un mapa ja destruït (pèrdua de context WebGL, o el doble muntatge del mode estricte en desenvolupament) no té estil.
  if (!(map as unknown as { style?: unknown }).style) return;
  try {
    [LABEL_ID, LINE_ID, HALO_ID].forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  } catch (e) {
    console.warn('[Isotermes] Error traient la capa:', e);
  }
}
