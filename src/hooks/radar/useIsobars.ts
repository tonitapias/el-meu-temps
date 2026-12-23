// src/hooks/radar/useIsobars.ts
// Capa d'isobares del radar: pressió a nivell del mar de l'ECMWF (0,25°) a l'hora del model més propera al
// fotograma que es veu, per sobre del radar i sota els llamps i els noms. A 500 hPa, les isohipses del mateix model
// (l'alçada del nivell, no són isobares), de la mateixa manera (utils/isobars.ts, ISOBAR_LEVELS).
//
// Com funciona (i per què no amb les rajoles vectorials de la biblioteca d'Open-Meteo, que a cada moviment del mapa
// tornaven a calcular totes les rajoles de la vista i a les màquines lentes es notava):
// 1. Es llegeix del fitxer .om només la zona que es veu, amb marge (el lector de la biblioteca, ecmwfGridReader.ts, ja
//    baixada per a la temperatura; els blocs llegits queden en memòria i moure's per la mateixa zona no baixa res).
// 2. Un worker suavitza el camp, traça les línies i en fa un GeoJSON (workers/isobars.worker.ts).
// 3. El mapa el rep com a enllaç blob: (setData) i el trosseja en el seu worker. Moure el mapa o fer zoom no
//    recalcula res: quines línies es veuen a cada zoom ho diu l'estil. Només es torna a traçar en sortir de la zona,
//    en acostar-s'hi molt o en canviar l'hora del model; mentrestant es continua veient l'anterior.
import { useEffect, useRef, useState, MutableRefObject } from 'react';
import type { Map, GeoJSONSource, FilterSpecification } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import { fieldTimeAt, spatialFileUrl, type SpatialLatest } from '../../utils/surfaceTemperature';
import {
  ISOBAR_COLORS,
  ISOBAR_CYCLE,
  ISOBAR_DOMAIN,
  ISOBAR_HALO_WIDTH,
  ISOBAR_LABEL,
  ISOBAR_LEVELS,
  ISOBAR_OPACITY,
  ISOBAR_CENTRE_SORT,
  ISOBAR_WIDTH,
  chaikinIterationsForZoom,
  coverBoundsFor,
  isobarCentreColor,
  isobarCentreText,
  isobarStepForZoom,
  needsNewCover,
  readBoundsFor,
  type Bounds,
  type IsobarLevel,
  type IsobarStep,
  type IsobarTheme
} from '../../utils/isobars';
import type { IsobarJob, IsobarResult } from '../../workers/isobars.worker';
import { loadSpatialLatest } from './spatialLatest';
import { loadEcmwfGridReader, readEcmwfZone, type EcmwfGridReader } from './ecmwfGridReader';
import { PLACE_LABEL_FONT } from '../../utils/mapLabels';

// --- Worker: un per pàgina, creat el primer cop que cal ---
let worker: Worker | null = null;
let nextJobId = 1;
const pendingJobs = new globalThis.Map<number, (r: IsobarResult) => void>();
const runJob = (job: Omit<IsobarJob, 'id'>): Promise<IsobarResult> => {
  if (!worker) {
    const w = new Worker(new URL('../../workers/isobars.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<IsobarResult>) => {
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
    worker!.postMessage({ ...job, id } satisfies IsobarJob, [job.grid.values.buffer]);
  });
};

// --- Resultats ja traçats (enllaços blob:), per hora i zona: l'animació va i ve entre dues hores del model ---
const MAX_CACHED = 4;
// Hores llegides per avançat que es recorden, per no repetir-les a cada pas de la reproducció.
const MAX_PREFETCHED = 24;
const traced = new globalThis.Map<string, string>();
let appliedUrl: string | null = null;
const remember = (key: string, url: string) => {
  traced.set(key, url);
  for (const [k, u] of traced) {
    if (traced.size <= MAX_CACHED) break;
    if (u === appliedUrl) continue;
    traced.delete(k);
    URL.revokeObjectURL(u);
  }
};

const SOURCE_ID = 'isobars-src';
// Les isotermes de 850 hPa (useIsotherms) es posen a sota de tot de les isobares: si totes dues hi són, les isobares
// queden per sobre.
export const ISOBAR_HALO_LAYER_ID = 'isobars-halo';
const HALO_ID = ISOBAR_HALO_LAYER_ID;
const LINE_ID = 'isobars-line';
const LABEL_ID = 'isobars-label';
// Els nuclis freds de la temperatura a 500 hPa (useColdCores) es posen just a sota: si xoquen, guanya la lletra.
export const ISOBAR_CENTRE_LAYER_ID = 'isobars-centres';
const CENTRE_ID = ISOBAR_CENTRE_LAYER_ID;
const IS_LINE: FilterSpecification = ['==', ['geometry-type'], 'LineString'];
const IS_POINT: FilterSpecification = ['==', ['geometry-type'], 'Point'];

interface Cover {
  bounds: Bounds;
  read: Bounds;
  step: IsobarStep;
  iterations: number;
}

export interface IsobarStatus {
  state: 'off' | 'loading' | 'ready' | 'error';
  /** Hora vàlida de les isobares que es veuen (segons). */
  validSec: number | null;
  /** Interval entre línies al zoom actual (hPa o, en alçada, dam). */
  step: IsobarStep;
  /** Nivell de les línies que es veuen (en canviar-lo, les anteriors fins que arriben les noves). */
  level: IsobarLevel;
}

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  enabled: boolean;
  /** En superfície (pressió a nivell del mar) o en alçada (isohipses de 500 hPa). */
  level: IsobarLevel;
  /** Fotograma del radar que es veu, o hora de la previsió o del satèl·lit (segons); null abans de tenir-ne: llavors, ara. */
  frameTimestamp: number | null;
  theme: IsobarTheme;
  /** Lletres d'alta i baixa de l'idioma (A/B, H/L, A/D). */
  letters: { high: string; low: string };
  /** Hores que es llegeixen per avançat un cop es veu la d'ara (la previsió a 6 dies, en reproduir). */
  prefetchSecs?: ReadonlyArray<number>;
}

const NO_SECS: ReadonlyArray<number> = [];

const boundsOf = (map: Map): Bounds | null => {
  const b = map.getBounds();
  return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
};

export function useIsobars({ mapRef, styleReadyRef, webglKey, enabled, level, frameTimestamp, theme, letters, prefetchSecs = NO_SECS }: Params): IsobarStatus {
  // Hores de l'última passada del model, i quan es van llegir (l'hora que es mostra si encara no hi ha fotograma).
  const [latest, setLatest] = useState<{ meta: SpatialLatest; loadedSec: number } | null>(null);
  const [failed, setFailed] = useState(false);
  // Zona traçada (canvia en sortir-ne o en acostar-s'hi molt) i interval al zoom actual.
  const [cover, setCover] = useState<Cover | null>(null);
  const [zoomStep, setZoomStep] = useState<IsobarStep>(4);
  // Què hi ha posat al mapa ara (clau nivell + hora + zona).
  const [shown, setShown] = useState<{ key: string; validSec: number; level: IsobarLevel } | null>(null);
  const libRef = useRef<EcmwfGridReader | null>(null);
  const coverRef = useRef<Cover | null>(null);
  const themeRef = useRef(theme);
  useEffect(() => { themeRef.current = theme; }, [theme]);
  const lettersRef = useRef(letters);
  useEffect(() => { lettersRef.current = letters; }, [letters]);

  // Hora del model més propera al fotograma i què es vol veure.
  const field = latest ? fieldTimeAt(latest.meta, frameTimestamp ?? latest.loadedSec, ISOBAR_CYCLE) : null;
  const valid = field?.valid ?? null;
  const reference = field?.reference ?? null;
  const wantedKey = enabled && valid && cover ? `${level}|${valid}|${cover.read.join(',')}|${cover.step}|${cover.iterations}` : null;

  // 1. Lector i hores del model, només amb la capa activa.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([loadEcmwfGridReader(), loadSpatialLatest(ISOBAR_DOMAIN)])
      .then(([lib, meta]) => {
        if (cancelled) return;
        libRef.current = lib;
        setFailed(false);
        setLatest({ meta, loadedSec: Date.now() / 1000 });
      })
      .catch((e) => {
        console.warn("[Isobares] No s'han pogut carregar:", e);
        if (!cancelled) setFailed(true);
      });
    return () => { cancelled = true; };
  }, [enabled]);

  // 2. Zona que es traça: la vista amb marge. Moure's una mica no en canvia; sortir-ne o acostar-s'hi molt, sí.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !latest || !map) return;
    const sync = () => {
      const view = boundsOf(map);
      if (!view) return;
      const zoom = map.getZoom();
      const step = isobarStepForZoom(zoom);
      setZoomStep(step);
      const current = coverRef.current;
      // Sense una zona nova, el zoom no pot demanar un interval més fi que el traçat.
      if (current && !needsNewCover(current.bounds, view) && step >= current.step) return;
      const bounds = coverBoundsFor(view);
      // Es traça per a un zoom i mig més a prop: fins aquí no cal tornar a llegir (veure needsNewCover).
      const next: Cover = {
        bounds,
        read: readBoundsFor(bounds),
        step: isobarStepForZoom(zoom + 1.5),
        iterations: chaikinIterationsForZoom(zoom + 1)
      };
      coverRef.current = next;
      setCover(next);
    };
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [enabled, latest, mapRef, webglKey]);

  // 3. Nivell + hora + zona → isobares traçades (de la memòria o del worker) → mapa. Mentre es traça la nova, es veu l'anterior.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!wantedKey || !valid || !reference || !cover || !map || !lib) return;
    const key = wantedKey;
    const validSec = Date.parse(valid) / 1000;

    const apply = (blobUrl: string): boolean => {
      if (!styleReadyRef.current || !map.getLayer(Z_LAYERS.PIS_5B_LIGHTNING)) return false;
      try {
        ensureLayers(map, blobUrl, themeRef.current, lettersRef.current);
        const src = map.getSource(SOURCE_ID) as GeoJSONSource | undefined;
        if (appliedUrl !== blobUrl) src?.setData(blobUrl as unknown as Parameters<GeoJSONSource['setData']>[0]);
        appliedUrl = blobUrl;
        setShown({ key, validSec, level });
      } catch (e) {
        console.warn('[Isobares] Error posant-les al mapa:', e);
      }
      return true;
    };
    // Amb el mapa encara carregant l'estil (en obrir el radar amb la capa ja traçada), s'espera que estigui a punt.
    let waiting: string | null = null;
    const onIdle = () => {
      if (waiting && apply(waiting)) {
        waiting = null;
        map.off('idle', onIdle);
      }
    };
    const show = (blobUrl: string) => {
      if (apply(blobUrl)) return;
      waiting = blobUrl;
      map.on('idle', onIdle);
    };

    const cached = traced.get(key);
    if (cached) {
      show(cached);
      return () => { map.off('idle', onIdle); };
    }

    const controller = new AbortController();
    let cancelled = false;
    const { variable, scale } = ISOBAR_LEVELS[level];
    const url = spatialFileUrl(ISOBAR_DOMAIN, reference, valid);
    readEcmwfZone(lib, url, variable, cover.read, controller.signal)
      .then((zone) =>
        runJob({
          grid: zone,
          step: cover.step,
          iterations: cover.iterations,
          inner: cover.bounds,
          scale
        })
      )
      .then((result) => {
        if (!result.ok) throw new Error(result.error);
        const blobUrl = URL.createObjectURL(result.blob);
        remember(key, blobUrl);
        if (cancelled) return;
        setFailed(false);
        show(blobUrl);
      })
      .catch((e) => {
        if (cancelled || controller.signal.aborted) return;
        console.warn("[Isobares] No s'han pogut traçar:", e);
        setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
      map.off('idle', onIdle);
    };
  }, [wantedKey, level, valid, reference, cover, mapRef, styleReadyRef]);

  // 3b. Lectura per avançat de les hores següents, un cop la d'ara ja es veu: el fitxer queda a la memòria de blocs de la
  // biblioteca i, en arribar-hi, només cal traçar-les.
  const isShown = shown !== null && shown.key === wantedKey;
  const prefetchKey = prefetchSecs.join(',');
  const prefetchedRef = useRef<Set<string>>(new Set());
  const readingRef = useRef<globalThis.Map<string, AbortController>>(new globalThis.Map());
  useEffect(() => {
    const lib = libRef.current;
    const reading = readingRef.current;
    const done = prefetchedRef.current;
    const keyOf = (time: string) => `${level}|${time}|${cover?.read.join(',')}`;
    const next = prefetchKey && latest && cover
      ? prefetchKey.split(',').flatMap((sec) => fieldTimeAt(latest.meta, Number(sec), ISOBAR_CYCLE) ?? []) : [];
    // Les que ja no calen es cancel·len (en pausa, totes); la d'ara, no: qui la dibuixa n'aprofita els blocs.
    const keep = new Set([...next.map((f) => f.valid), ...(valid ? [valid] : [])].map(keyOf));
    reading.forEach((controller, key) => {
      if (keep.has(key)) return;
      reading.delete(key);
      controller.abort();
    });
    if (!isShown || !lib || !latest || !cover) return;
    next.forEach((ahead) => {
      const key = keyOf(ahead.valid);
      if (done.has(key) || reading.has(key)) return;
      const controller = new AbortController();
      reading.set(key, controller);
      readEcmwfZone(lib, spatialFileUrl(ISOBAR_DOMAIN, ahead.reference, ahead.valid), ISOBAR_LEVELS[level].variable, cover.read, controller.signal)
        .then(() => {
          done.add(key);
          while (done.size > MAX_PREFETCHED) done.delete(done.values().next().value as string);
        })
        .catch(() => { /* cancel·lada, o ja es llegiran en arribar-hi */ })
        .finally(() => { if (reading.get(key) === controller) reading.delete(key); });
    });
  }, [isShown, prefetchKey, latest, cover, level, valid]);
  useEffect(() => {
    const reading = readingRef.current;
    return () => { reading.forEach((controller) => controller.abort()); reading.clear(); };
  }, []);

  // 4. Colors segons el fons.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !shown || !map || !map.getLayer(LINE_ID)) return;
    try {
      applyTheme(map, theme);
    } catch (e) {
      console.warn('[Isobares] Error canviant els colors:', e);
    }
  }, [enabled, theme, shown, mapRef]);

  // 4b. Lletres de l'idioma.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !shown || !map || !map.getLayer(CENTRE_ID)) return;
    try {
      map.setLayoutProperty(CENTRE_ID, 'text-field', isobarCentreText(letters.high, letters.low) as unknown as string);
    } catch (e) {
      console.warn("[Isobares] Error canviant les lletres:", e);
    }
  }, [enabled, letters.high, letters.low, shown, mapRef]);

  // 5. En apagar la capa (o amb un mapa nou, després de perdre el context WebGL): fora del mapa i a començar de nou.
  useEffect(() => {
    if (!enabled) return;
    const map = mapRef.current;
    return () => {
      if (map) removeLayers(map);
      appliedUrl = null;
      coverRef.current = null;
      setCover(null);
      setShown(null);
    };
  }, [enabled, webglKey, mapRef]);

  if (!enabled) return OFF_STATUS;
  return {
    // Si l'hora o la zona noves no es poden traçar, es continuen veient les anteriors (la llegenda en diu l'hora).
    state: shown ? (shown.key === wantedKey || failed ? 'ready' : 'loading') : failed ? 'error' : 'loading',
    validSec: shown?.validSec ?? null,
    step: zoomStep,
    level: shown?.level ?? level
  };
}

const OFF_STATUS: IsobarStatus = { state: 'off', validSec: null, step: 4, level: 'surface' };

function ensureLayers(map: Map, blobUrl: string, theme: IsobarTheme, letters: { high: string; low: string }) {
  if (map.getSource(SOURCE_ID)) return;
  const c = ISOBAR_COLORS[theme];
  map.addSource(SOURCE_ID, {
    type: 'geojson',
    data: blobUrl,
    // Les línies ja venen arrodonides: més enllà del zoom 10 només cal ampliar les rajoles.
    maxzoom: 10,
    buffer: 64
  } as unknown as Parameters<Map['addSource']>[1]);
  appliedUrl = blobUrl;
  const before = Z_LAYERS.PIS_5B_LIGHTNING;
  map.addLayer({
    id: HALO_ID,
    type: 'line',
    source: SOURCE_ID,
    filter: IS_LINE,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': c.halo,
      'line-width': ISOBAR_HALO_WIDTH as unknown as number,
      'line-blur': 1.2,
      'line-opacity': ISOBAR_OPACITY as unknown as number
    }
  }, before);
  map.addLayer({
    id: LINE_ID,
    type: 'line',
    source: SOURCE_ID,
    filter: IS_LINE,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': c.line,
      'line-width': ISOBAR_WIDTH as unknown as number,
      'line-opacity': ISOBAR_OPACITY as unknown as number
    }
  }, before);
  map.addLayer({
    id: LABEL_ID,
    type: 'symbol',
    source: SOURCE_ID,
    filter: IS_LINE,
    layout: {
      'symbol-placement': 'line',
      // Prou a prop perquè cada línia en dugui algun encara que els noms de lloc n'amaguin uns quants.
      'symbol-spacing': 240,
      // Primer els números de les línies de 4 hPa, després les de 2 i les d'1.
      'symbol-sort-key': ['match', ['get', 'k'], 4, 0, 2, 1, 2],
      'text-field': ISOBAR_LABEL as unknown as string,
      'text-font': PLACE_LABEL_FONT,
      'text-size': 11.5,
      'text-max-angle': 40,
      'text-padding': 2,
      'text-keep-upright': true
    },
    paint: {
      'text-color': c.text,
      'text-halo-color': c.textHalo,
      'text-halo-width': 1.6
    }
  }, before);
  // Altes i baixes: al capdamunt, per sobre dels noms de lloc. Les capes de més amunt es col·loquen primer: els noms
  // i els números de les línies s'aparten de la lletra, i no al revés.
  map.addLayer({
    id: CENTRE_ID,
    type: 'symbol',
    source: SOURCE_ID,
    filter: IS_POINT,
    layout: {
      'text-field': isobarCentreText(letters.high, letters.low) as unknown as string,
      'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
      'text-size': 22,
      'text-line-height': 1,
      'text-padding': 6,
      'symbol-sort-key': ISOBAR_CENTRE_SORT as unknown as number
    },
    paint: {
      'text-color': isobarCentreColor(theme) as unknown as string,
      'text-halo-color': c.textHalo,
      'text-halo-width': 2
    }
  });
}

function applyTheme(map: Map, theme: IsobarTheme) {
  const c = ISOBAR_COLORS[theme];
  map.setPaintProperty(HALO_ID, 'line-color', c.halo);
  map.setPaintProperty(LINE_ID, 'line-color', c.line);
  map.setPaintProperty(LABEL_ID, 'text-color', c.text);
  map.setPaintProperty(LABEL_ID, 'text-halo-color', c.textHalo);
  map.setPaintProperty(CENTRE_ID, 'text-color', isobarCentreColor(theme) as unknown as string);
  map.setPaintProperty(CENTRE_ID, 'text-halo-color', c.textHalo);
}

function removeLayers(map: Map) {
  // Un mapa ja destruït (pèrdua de context WebGL, o el doble muntatge del mode estricte en desenvolupament) no té estil.
  if (!(map as unknown as { style?: unknown }).style) return;
  try {
    [CENTRE_ID, LABEL_ID, LINE_ID, HALO_ID].forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  } catch (e) {
    console.warn('[Isobares] Error traient la capa:', e);
  }
}
