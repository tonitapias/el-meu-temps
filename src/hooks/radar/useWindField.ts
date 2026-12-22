// src/hooks/radar/useWindField.ts
// Mapa de vent propi (pestanya Vent del radar): el vent a 10 m del model, com a camp de colors de velocitat i com a
// partícules en moviment (windParticles.ts), al mateix mapa de Mapbox que el radar.
//
// Com funciona:
// 1. Amb cada vista nova es tria el model (pickWindTierIndex): el més fi que encara valgui la pena a aquest zoom i
//    cobreixi la vista. L'HD del lloc consultat de prop, l'AROME de 2,5 km o l'ARPEGE d'Europa a escala regional, i
//    l'ECMWF de 0,25° de lluny o fora d'Europa.
// 2. Per a l'hora de la barra (atSec), aquest model si la té, o el següent més gruixut que la tingui: l'AROME arriba
//    a dos dies, l'ARPEGE a quatre i l'ECMWF a sis (resolveTierForTime).
// 3. Se'n llegeix la zona que es veu, amb marge (el mateix lector de la biblioteca d'Open-Meteo que les isobares i la
//    temperatura). Una sola lectura serveix per als colors i les partícules; les graelles llegides es guarden, i amb
//    la reproducció en marxa es llegeixen per avançat les hores següents (prefetchSecs).
// 4. Amb la graella: una font de rajoles pròpia (cada píxel, el color de la velocitat) sota les línies de costa, i
//    les partícules a sobre del mapa. Moure's per dins de la zona no torna a llegir res; sortir-ne, canviar de model
//    o d'hora, sí.
// 5. Amb «Ratxes» (mode 'gusts'), els colors són la ratxa a 10 m, amb la seva pròpia cadena de models (els mateixos,
//    però el global és el GFS: l'ECMWF de 0,25° no publica ratxes), i les partícules continuen amb el vent.
// 6. Amb «Jet» (mode 'jet'), el vent a JET_HPA hPa de l'ECMWF de 0,25° (no hi ha cap altre model): colors amb la paleta
//    del jet (JET_STOPS) i partícules amb aquest vent, més lentes (JET_PARTICLE_SPEED_SCALE).
import { useCallback, useEffect, useMemo, useRef, useState, MutableRefObject } from 'react';
import type { Map } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import { coverBoundsFor, needsNewCover, type Bounds } from '../../utils/isobars';
import { spatialFileUrl, surfaceTempModelsFor, type SpatialLatest } from '../../utils/surfaceTemperature';
import {
  JET_HPA,
  JET_PARTICLE_SPEED_SCALE,
  componentsFromSpeedDir,
  gridBounds,
  lastThreeHourlySec,
  paletteForMode,
  pickWindTierIndex,
  windTierZoom,
  renderWindTile,
  resolveTierForTime,
  windTimelineSteps,
  type SpeedGrid,
  type WindColorMode,
  type WindGrid,
  type WindPalette,
  type WindTier
} from '../../utils/windField';
import { loadSpatialLatest } from './spatialLatest';
import { WindParticles } from './windParticles';
import { sampleShownWind, type MapProbeSample } from '../../utils/mapProbe';

type OmLib = typeof import('./openMeteoLayerLib');
type OmReader = ReturnType<OmLib['getProtocolInstance']>['omFileReader'];
interface RegularGrid { type: 'regular'; nx: number; ny: number; latMin: number; lonMin: number; dx: number; dy: number }
interface Lib { om: OmLib; reader: OmReader }

const WIND_VAR = 'wind_u_component_10m';
const GUST_VAR = 'wind_gusts_10m';
// La biblioteca llegeix les dues components de qualsevol nivell en demanar-ne una, com a 10 m.
const JET_VAR = `wind_u_component_${JET_HPA}hPa` as const;
const COLOR_OPACITY = 0.86;
const TILE_PX = 256;
// Arrossegant la barra, només es llegeix l'hora on el dit s'atura (les ja llegides es veuen de seguida igualment).
const READ_DEBOUNCE_MS = 120;

// Models per sota de l'HD del lloc. L'AROME HD té una versió de 2,5 km del mateix model, que és la que es veu a la
// vista inicial del radar; els altres HD passen directament a l'ARPEGE o a l'ECMWF.
const LITE_OF_HD: Partial<Record<string, { domain: string; label: string }>> = {
  meteofrance_arome_france_hd: { domain: 'meteofrance_arome_france0025', label: 'AROME' }
};
const EUROPE = { domain: 'meteofrance_arpege_europe', label: 'ARPEGE' };
const GLOBAL = { domain: 'ecmwf_ifs025', label: 'ECMWF' };
// Ratxes al món: el GFS de 0,25° (fins a 16 dies), una graella regular com la de l'ECMWF de 0,25°, que no en té.
// L'ECMWF de 9 km sí que en té, però és una graella gaussiana que es llegeix per files senceres: amb el mapa
// allunyat serien uns quants MB per hora.
const GLOBAL_GUSTS = { domain: 'ncep_gfs025', label: 'GFS' };

// --- Lector: una sola vegada per pàgina (la mateixa instància i memòria de blocs que les altres capes .om) ---
let libPromise: Promise<Lib> | null = null;
const loadLib = () => {
  if (!libPromise) {
    libPromise = import('./openMeteoLayerLib').then((om) => ({ om, reader: om.getProtocolInstance(om.appOmProtocolSettings).omFileReader }));
    libPromise.catch(() => { libPromise = null; });
  }
  return libPromise;
};

const regularGridOf = (om: OmLib, domain: string): RegularGrid | null => {
  const g = om.domainOptions.find((d) => d.value === domain)?.grid as Partial<RegularGrid> | undefined;
  if (!g || g.type !== 'regular' || !g.nx || !g.ny || g.latMin === undefined || g.lonMin === undefined || !g.dx || !g.dy) return null;
  return g as RegularGrid;
};
const regularBounds = (g: RegularGrid): Bounds => [g.lonMin, g.latMin, g.lonMin + g.dx * (g.nx - 1), g.latMin + g.dy * (g.ny - 1)];
const clampTo = (b: Bounds, area: Bounds | null): Bounds =>
  area ? [Math.max(b[0], area[0]), Math.max(b[1], area[1]), Math.min(b[2], area[2]), Math.min(b[3], area[3])] : b;

/** Models que es poden llegir per al lloc consultat, del més fi al global. */
const tiersFor = (om: OmLib, lat: number, lon: number, global: { domain: string; label: string }): WindTier[] => {
  const tiers: WindTier[] = [];
  const add = (domain: string, label: string, global = false) => {
    const g = regularGridOf(om, domain);
    if (g) tiers.push({ domain, label, cellDeg: g.dx, area: global ? null : regularBounds(g) });
  };
  const hd = surfaceTempModelsFor(lat, lon).hd;
  if (hd) {
    add(hd.domain, hd.label);
    const lite = LITE_OF_HD[hd.domain];
    if (lite) add(lite.domain, lite.label);
  }
  add(EUROPE.domain, EUROPE.label);
  add(global.domain, global.label, true);
  return tiers;
};

// --- Graelles ja llegides (per variable, model, hora i zona) i les que s'estan llegint: avançar fins a una hora
// llegida per avançat, o tornar-hi, no la torna a baixar ---
const MAX_CACHED = 12;
type AnyGrid = WindGrid | SpeedGrid;
const grids = new globalThis.Map<string, AnyGrid>();
const inflight = new globalThis.Map<string, Promise<AnyGrid>>();
const remember = (key: string, grid: AnyGrid) => {
  grids.delete(key);
  grids.set(key, grid);
  while (grids.size > MAX_CACHED) grids.delete(grids.keys().next().value as string);
};

/** Una variable que es llegeix, amb la seva cadena de models i el que hi toca pel zoom. */
interface Field {
  variable: typeof WIND_VAR | typeof GUST_VAR | typeof JET_VAR;
  tiers: WindTier[];
  /** Model triat pel zoom. */
  from: number;
}

interface Cover {
  /** Nou a cada zona: forma part de què es vol veure (wantedKey). */
  id: number;
  wind: Field;
  gusts: Field;
  /** Només el global: cap altre model publica el vent a JET_HPA hPa al dipòsit. */
  jet: Field;
  view: Bounds;
  /** Zona que es llegeix (sense retallar al domini de cada model). */
  bounds: Bounds;
}

interface Resolved<G extends AnyGrid> { grid: G; label: string; validSec: number }

/** Graella d'una variable per a una zona i una hora: de la memòria, de la lectura en curs o del fitxer. */
async function gridFor(lib: Lib, cover: Cover, field: Field, atSec: number): Promise<Resolved<AnyGrid>> {
  const found = await resolveTierForTime<SpatialLatest>(field.tiers, field.from, cover.view, atSec, loadSpatialLatest, field.variable);
  if (!found) throw new Error(`cap model no té ${field.variable} a aquesta hora`);
  const { tier, valid, meta } = found;
  const bounds = clampTo(cover.bounds, tier.area);
  const key = `${field.variable}|${tier.domain}|${valid}|${bounds.map((v) => v.toFixed(2)).join(',')}`;
  const validSec = Date.parse(valid) / 1000;
  const cached = grids.get(key);
  if (cached) {
    remember(key, cached);
    return { grid: cached, label: tier.label, validSec };
  }
  let reading = inflight.get(key);
  if (!reading) {
    reading = readGrid(lib, field.variable, tier.domain, spatialFileUrl(tier.domain, meta.reference_time, valid), bounds)
      .then((grid) => {
        remember(key, grid);
        return grid;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, reading);
  }
  return { grid: await reading, label: tier.label, validSec };
}

/** El que es veu: el vent (partícules) i el camp dels colors (el mateix vent, les ratxes o el jet, amb el seu nivell). */
interface Shown { wind: Resolved<WindGrid>; colors: Resolved<AnyGrid>; hpa?: number }

const windFor = (lib: Lib, cover: Cover, atSec: number) => gridFor(lib, cover, cover.wind, atSec) as Promise<Resolved<WindGrid>>;
const gustsFor = (lib: Lib, cover: Cover, atSec: number) => gridFor(lib, cover, cover.gusts, atSec) as Promise<Resolved<SpeedGrid>>;
const jetFor = (lib: Lib, cover: Cover, atSec: number) => gridFor(lib, cover, cover.jet, atSec) as Promise<Resolved<WindGrid>>;

/** Què es llegeix per a un mode: el jet (colors i partícules), o el vent de 10 m amb els colors del vent o de les ratxes. */
const shownFor = (lib: Lib, cover: Cover, mode: WindColorMode, atSec: number): Promise<Shown> =>
  mode === 'jet'
    ? jetFor(lib, cover, atSec).then((jet) => ({ wind: jet, colors: jet, hpa: JET_HPA }))
    : Promise.all([windFor(lib, cover, atSec), mode === 'gusts' ? gustsFor(lib, cover, atSec) : null])
      .then(([wind, gusts]) => ({ wind, colors: gusts ?? wind }));

async function readGrid(lib: Lib, variable: Field['variable'], domain: string, url: string, bounds: Bounds): Promise<AnyGrid> {
  const grid = regularGridOf(lib.om, domain);
  if (!grid) throw new Error(`${domain}: graella desconeguda`);
  const ranges = lib.om.getRanges(grid as unknown as Parameters<OmLib['getRanges']>[0], bounds);
  const [rows, cols] = ranges;
  const t0 = performance.now();
  // Vent: una sola lectura. En demanar una component, la biblioteca llegeix les dues i torna la velocitat (m/s) i la
  // direcció d'on ve el vent (graus); d'aquí es refan u i v. Ratxes: només la velocitat.
  const { values, directions } = await lib.reader.readVariable(url, variable, ranges);
  const nx = cols.end - cols.start;
  const ny = rows.end - rows.start;
  if (!values || (variable !== GUST_VAR && !directions)) throw new Error('sense valors');
  if (values.length !== nx * ny || (directions && directions.length !== nx * ny)) throw new Error(`mida inesperada: ${values.length} ≠ ${nx}×${ny}`);
  // Què s'ha llegit i quant ha trigat (només en desenvolupament).
  if (import.meta.env.DEV) {
    const w = window as unknown as { __meteoaiWindReads?: unknown[] };
    (w.__meteoaiWindReads ??= []).push({ variable, domain, url: url.slice(url.lastIndexOf('/') + 1), nx, ny, ms: Math.round(performance.now() - t0) });
  }
  const geometry = { nx, ny, lon0: grid.lonMin + cols.start * grid.dx, lat0: grid.latMin + rows.start * grid.dy, dx: grid.dx, dy: grid.dy };
  if (variable === GUST_VAR) return { ...geometry, speed: Float32Array.from(values) };
  return { ...geometry, ...componentsFromSpeedDir(values, directions as ArrayLike<number>) };
}

export interface WindChain { domains: string[]; from: string }

export interface WindFieldStatus {
  state: 'off' | 'loading' | 'ready' | 'error';
  label: string | null;
  validSec: number | null;
  /** L'hora demanada (atSec) quan ja es veu; null mentre es llegeix. */
  readyAtSec: number | null;
  /** Models dels colors, del més fi al global, i el que hi toca amb aquest zoom; null fins que se sap. Per a la barra. */
  chain: WindChain | null;
  /** Vent (o ratxa, amb els colors de ratxes) en un punt, de les graelles que es veuen. Vegeu MapProbeSample. */
  sampleAt: (lat: number, lon: number) => Promise<MapProbeSample>;
}

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  enabled: boolean;
  lat: number;
  lon: number;
  /** Hora de la barra (segons): es llegeix la del model més propera. */
  atSec: number;
  /** Què pinten els colors: el vent o les ratxes. */
  mode: WindColorMode;
  /** Hores que es llegeixen per avançat un cop es veu atSec (les següents, amb la reproducció en marxa). */
  prefetchSecs: ReadonlyArray<number>;
}

const boundsOf = (map: Map): Bounds | null => {
  const b = map.getBounds();
  return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
};

// Zoom fins al qual es pinten rajoles de colors noves: on cada cel·la del model ja fa 8 píxels de rajola. Més a prop,
// Mapbox amplia les d'aquest zoom (amb el filtre lineal), que es veuen igual i no cal tornar a pintar.
const colorMaxZoom = (cellDeg: number) => Math.min(10, Math.max(3, Math.ceil(Math.log2((8 * 360) / (TILE_PX * cellDeg)))));

let layerSeq = 0;
let coverSeq = 0;
const LAYER_PREFIX = 'wind-colors-';
const OUTLINES_ID = 'wind-outlines';

// Costa i fronteres per sobre dels colors: sense, i amb el mapa sense noms (com el deixa el radar de fàbrica), no se
// sap on s'és. Les mateixes línies que la capa de costa del radar (useMapLifecycle), que fora d'aquesta
// capa és amagada; se'n copien el filtre i el color perquè siguin idèntiques.
function ensureOutlines(map: Map) {
  if (map.getLayer(OUTLINES_ID) || !map.getSource('outline-src')) return;
  try {
    map.addLayer({
      id: OUTLINES_ID,
      type: 'line',
      source: 'outline-src',
      'source-layer': 'country_boundaries',
      filter: map.getFilter(Z_LAYERS.PIS_4B_OUTLINES) ?? true,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': map.getPaintProperty(Z_LAYERS.PIS_4B_OUTLINES, 'line-color') ?? 'rgba(255,255,255,0.55)',
        'line-width': map.getPaintProperty(Z_LAYERS.PIS_4B_OUTLINES, 'line-width') ?? 1
      }
    } as Parameters<Map['addLayer']>[0], Z_LAYERS.PIS_4B_OUTLINES);
  } catch (e) {
    console.warn('[Vent] Error afegint la costa:', e);
  }
}

export function useWindField({ mapRef, styleReadyRef, webglKey, enabled, lat, lon, atSec, mode, prefetchSecs }: Params): WindFieldStatus {
  const [lib, setLib] = useState<Lib | null>(null);
  const [cover, setCover] = useState<Cover | null>(null);
  const [shown, setShown] = useState<{ forKey: string; label: string; validSec: number } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [libFailed, setLibFailed] = useState(false);
  const coverRef = useRef<Cover | null>(null);
  const particlesRef = useRef<WindParticles | null>(null);
  const liveLayersRef = useRef<string[]>([]);
  const lastColorGridRef = useRef<AnyGrid | null>(null);
  const lastWindGridRef = useRef<WindGrid | null>(null);
  // Les graelles que es veuen ara (partícules i colors), amb el model i l'hora: per al valor d'un punt (sampleAt).
  const shownGridsRef = useRef<Shown | null>(null);
  // Sense cap graella encara (s'està llegint): no se sap.
  const sampleAt = useCallback(async (pLat: number, pLon: number): Promise<MapProbeSample> =>
    (shownGridsRef.current ? sampleShownWind(shownGridsRef.current, pLat, pLon) : undefined), []);

  const chain = useMemo<WindChain | null>(() => {
    const field = cover?.[mode];
    return field ? { domains: field.tiers.map((tier) => tier.domain), from: field.tiers[field.from].domain } : null;
  }, [cover, mode]);

  const wantedKey = cover ? `${cover.id}|${atSec}|${mode}` : null;

  // 1. Lector, només amb el mapa de vent obert.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadLib()
      .then((l) => { if (!cancelled) { setLib(l); setLibFailed(false); } })
      .catch((e) => {
        console.warn("[Vent] No s'ha pogut carregar:", e);
        if (!cancelled) setLibFailed(true);
      });
    return () => { cancelled = true; };
  }, [enabled]);

  // 2. Model del zoom i zona que es llegeix, amb cada vista nova.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !lib || !map) return;
    const windTiers = tiersFor(lib.om, lat, lon, GLOBAL);
    const gustTiers = tiersFor(lib.om, lat, lon, GLOBAL_GUSTS);
    const jetTiers = windTiers.slice(-1);
    const sync = () => {
      const view = boundsOf(map);
      if (!view) return;
      const zoom = windTierZoom(map.getZoom(), map.getPitch());
      const wind: Field = { variable: WIND_VAR, tiers: windTiers, from: pickWindTierIndex(windTiers, view, zoom) };
      const gusts: Field = { variable: GUST_VAR, tiers: gustTiers, from: pickWindTierIndex(gustTiers, view, zoom) };
      const jet: Field = { variable: JET_VAR, tiers: jetTiers, from: 0 };
      const current = coverRef.current;
      if (current && current.wind.from === wind.from && current.gusts.from === gusts.from && !needsNewCover(current.bounds, view)) return;
      const next: Cover = { id: ++coverSeq, wind, gusts, jet, view, bounds: coverBoundsFor(view) };
      coverRef.current = next;
      setCover(next);
    };
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [enabled, lib, lat, lon, mapRef, webglKey]);

  // 3. Zona + hora → graella → colors i partícules.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !lib || !cover || !map || !wantedKey) return;
    const key = wantedKey;
    let cancelled = false;
    let waiting: Shown | null = null;

    const palette = paletteForMode(mode);
    const apply = (shownNow: Shown) => {
      const { wind, colors } = shownNow;
      if (!styleReadyRef.current || !map.getLayer(Z_LAYERS.PIS_4B_OUTLINES)) return false;
      ensureOutlines(map);
      // La mateixa graella (p. ex. l'ECMWF, de 3 en 3 h, en dues hores seguides de la barra): no cal tornar-la a pintar.
      if (colors.grid !== lastColorGridRef.current || liveLayersRef.current.length === 0) {
        addColorLayer(map, colors.grid, liveLayersRef.current, colorMaxZoom(colors.grid.dx), palette);
        lastColorGridRef.current = colors.grid;
      }
      if (wind.grid !== lastWindGridRef.current) {
        particlesRef.current?.setGrid(wind.grid, mode === 'jet' ? JET_PARTICLE_SPEED_SCALE : 1);
        lastWindGridRef.current = wind.grid;
      }
      shownGridsRef.current = shownNow;
      // La llegenda diu el model dels colors.
      setShown({ forKey: key, label: colors.label, validSec: colors.validSec });
      return true;
    };
    const onIdle = () => {
      if (waiting && apply(waiting)) {
        waiting = null;
        map.off('idle', onIdle);
      }
    };
    const timer = setTimeout(() => {
      shownFor(lib, cover, mode, atSec)
        .then((r) => {
          if (cancelled) return;
          if (apply(r)) return;
          waiting = r;
          map.on('idle', onIdle);
        })
        .catch((e) => {
          if (cancelled) return;
          console.warn("[Vent] No s'ha pogut llegir:", e);
          setFailedKey(key);
        });
    }, READ_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      map.off('idle', onIdle);
    };
  }, [enabled, lib, cover, atSec, mode, wantedKey, mapRef, styleReadyRef]);

  // 4. Lectura per avançat de les hores següents, un cop la d'ara ja es veu.
  const isReady = !!shown && shown.forKey === wantedKey;
  const prefetchKey = prefetchSecs.join(',');
  useEffect(() => {
    if (!enabled || !lib || !cover || !isReady || !prefetchKey) return;
    prefetchKey.split(',').map(Number).forEach((sec) => {
      shownFor(lib, cover, mode, sec).catch(() => { /* ja es tornarà a provar en arribar-hi */ });
    });
  }, [enabled, lib, cover, mode, isReady, prefetchKey]);

  // 5. Partícules: mentre el mapa de vent és obert.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map) return;
    const particles = new WindParticles(map);
    particlesRef.current = particles;
    particles.setActive(true);
    return () => {
      particles.destroy();
      particlesRef.current = null;
    };
  }, [enabled, webglKey, mapRef]);

  // 6. En tancar-lo (o amb un mapa nou): fora del mapa i a començar de nou.
  useEffect(() => {
    if (!enabled) return;
    const map = mapRef.current;
    const live = liveLayersRef.current;
    return () => {
      if (map && (map as unknown as { style?: unknown }).style) {
        live.forEach((id) => removeColorLayer(map, id));
        try {
          if (map.getLayer(OUTLINES_ID)) map.removeLayer(OUTLINES_ID);
        } catch (e) {
          console.warn('[Vent] Error traient la costa:', e);
        }
      }
      live.length = 0;
      lastColorGridRef.current = null;
      lastWindGridRef.current = null;
      shownGridsRef.current = null;
      coverRef.current = null;
      setCover(null);
      setShown(null);
      setFailedKey(null);
    };
  }, [enabled, webglKey, mapRef]);

  if (!enabled) return { ...OFF_STATUS, sampleAt };
  const failed = libFailed || (failedKey !== null && failedKey === wantedKey);
  return {
    state: isReady ? 'ready' : failed ? 'error' : 'loading',
    label: shown?.label ?? null,
    validSec: shown?.validSec ?? null,
    readyAtSec: isReady ? atSec : null,
    chain,
    sampleAt
  };
}

const OFF_STATUS: Omit<WindFieldStatus, 'sampleAt'> = { state: 'off', label: null, validSec: null, readyAtSec: null, chain: null };


/**
 * Passos de la barra de previsió del mapa de vent: d'ara fins a l'última hora de l'ECMWF de 3 en 3 h (windTimelineSteps). Fins que
 * se sap, o si no es pot saber, només l'hora d'ara.
 */
export function useWindTimeline(enabled: boolean, nowSec: number): number[] {
  const [lastValidSec, setLastValidSec] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadSpatialLatest(GLOBAL.domain)
      .then((meta) => {
        const last = lastThreeHourlySec(meta.valid_times);
        if (!cancelled && last !== null) setLastValidSec(last);
      })
      .catch((e) => console.warn("[Vent] No s'han pogut saber les hores:", e));
    return () => { cancelled = true; };
  }, [enabled]);
  return useMemo(() => windTimelineSteps(nowSec, lastValidSec ?? nowSec), [nowSec, lastValidSec]);
}

// --- Camp de colors: una font de rajoles pròpia per graella. La nova es posa a sobre de l'anterior, que es treu
// quan la nova ja és dibuixada: on encara no hi ha rajola nova es veu la vella, i el mapa no es queda en blanc. ---
function addColorLayer(map: Map, grid: AnyGrid, live: string[], maxzoom: number, palette: WindPalette) {
  const id = `${LAYER_PREFIX}${++layerSeq}`;
  const [w, s, e, n] = gridBounds(grid);
  try {
    map.addSource(id, {
      type: 'custom',
      id,
      dataType: 'raster',
      tileSize: 512,
      minzoom: 0,
      maxzoom,
      bounds: [Math.max(-180, w), Math.max(-85, s), Math.min(180, e), Math.min(85, n)],
      loadTile: async ({ z, x, y }: { z: number; x: number; y: number }) => renderWindTile(grid, z, x, y, TILE_PX, palette)
    } as unknown as Parameters<Map['addSource']>[1]);
    map.addLayer({
      id,
      type: 'raster',
      source: id,
      paint: { 'raster-opacity': COLOR_OPACITY, 'raster-fade-duration': 0, 'raster-resampling': 'linear' }
    }, map.getLayer(OUTLINES_ID) ? OUTLINES_ID : Z_LAYERS.PIS_4B_OUTLINES);
    live.push(id);
  } catch (err) {
    console.warn('[Vent] Error afegint els colors:', err);
    return;
  }
  // Les anteriors (i només les anteriors: n'hi pot haver una de més nova) fora quan aquesta ja té les rajoles.
  const onIdle = () => {
    map.off('idle', onIdle);
    const idx = live.indexOf(id);
    if (idx < 0 || !map.getSource(id)) return;
    live.splice(0, idx).forEach((old) => removeColorLayer(map, old));
  };
  map.on('idle', onIdle);
}

function removeColorLayer(map: Map, id: string) {
  try {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  } catch (e) {
    console.warn('[Vent] Error traient els colors:', e);
  }
}
