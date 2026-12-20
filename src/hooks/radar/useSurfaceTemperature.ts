// src/hooks/radar/useSurfaceTemperature.ts
// Capa «Temperatura»: temperatura a 2 m del model, sota les línies de costa i el radar (al lloc de l'Airmass). Dues
// capes per hora: el global (ECMWF) a sota i, si el lloc consultat en té, l'HD de l'app a sobre. L'hora és la del
// model més propera al fotograma que es veu. En canviar d'hora, la nova es carrega amagada i només substitueix
// l'anterior quan ja és a punt: el mapa no es queda mai en blanc. En alçada, la de 850 o 500 hPa: només l'ECMWF de 0,25°
// (TempLevel, a utils/surfaceTemperature.ts), amb la seva paleta. En canviar de nivell, en canvi, el d'abans s'amaga
// de seguida: dos nivells no es barregen mai.
// La biblioteca d'Open-Meteo (lector .om en WebAssembly + workers) es baixa només el primer cop que s'activa.
import { useCallback, useEffect, useMemo, useRef, useState, MutableRefObject } from 'react';
import type { Map, MapSourceDataEvent } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import { loadSpatialLatest as loadLatest } from './spatialLatest';
import {
  SURFACE_TEMP_OPACITY,
  TEMP_LEVEL_VARIABLE,
  nearestValidTime,
  spatialFileUrl,
  surfaceTempColorScale,
  surfaceTempModelsFor,
  surfaceTempTiersFor,
  type SpatialLatest,
  type SurfaceTempModel,
  type TempLevel
} from '../../utils/surfaceTemperature';
import { sampleTemperature, type MapProbeSample, type TempLayerRef } from '../../utils/mapProbe';

type OmLib = typeof import('./openMeteoLayerLib');
type OmAdapter = ReturnType<OmLib['addMapboxProtocolSupport']>;

// --- Biblioteca: una sola vegada per pàgina ---
let libPromise: Promise<{ om: OmLib; adapter: OmAdapter }> | null = null;
const loadLib = () => {
  if (!libPromise) {
    libPromise = import('./openMeteoLayerLib').then((om) => {
      const adapter = om.addMapboxProtocolSupport();
      const scale = surfaceTempColorScale();
      // La biblioteca busca primer l'escala pel nom exacte de la variable: les de 850 i 500 hPa tenen la seva.
      adapter.addProtocol('om', om.omProtocol as unknown as Parameters<OmAdapter['addProtocol']>[1], {
        ...om.appOmProtocolSettings,
        colorScales: {
          ...om.appOmProtocolSettings.colorScales,
          temperature_2m: scale,
          temperature: scale,
          [TEMP_LEVEL_VARIABLE.mid]: surfaceTempColorScale('mid'),
          [TEMP_LEVEL_VARIABLE.upper]: surfaceTempColorScale('upper')
        }
      });
      return { om, adapter };
    });
    libPromise.catch(() => { libPromise = null; });
  }
  return libPromise;
};

type Tier = 'global' | 'hd';
const LAYER_PREFIX = 'sfc-temp-';
// La zona llegida forma part de l'identificador: una capa només té dades de la zona que es veia quan es va crear. El
// nivell, també: el mateix fitxer de l'ECMWF porta la de 2 m, la de 850 hPa i la de 500 hPa.
const layerSuffixOf = (level: TempLevel, area: number) => `-${level}-a${area}`;
const layerIdOf = (tier: Tier, level: TempLevel, domain: string, valid: string, area: number) =>
  `${LAYER_PREFIX}${tier}-${domain}-${valid}${layerSuffixOf(level, area)}`;

type Bounds = [west: number, south: number, east: number, north: number];
// Marge al voltant de la vista que també es llegeix: un desplaçament petit no obliga a tornar a llegir.
const READ_MARGIN = 0.2;
const paddedBounds = ([w, s, e, n]: Bounds): Bounds => {
  const dx = (e - w) * READ_MARGIN;
  const dy = (n - s) * READ_MARGIN;
  return [w - dx, Math.max(-85, s - dy), e + dx, Math.min(85, n + dy)];
};
const contains = (outer: Bounds, inner: Bounds) =>
  inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];
const areaOf = ([w, s, e, n]: Bounds) => Math.max(0, e - w) * Math.max(0, n - s);
// Després d'acostar-s'hi un parell de zooms, la zona llegida també s'encongeix: si no, cada hora nova de
// l'animació tornaria a llegir la zona gran d'abans (fins a tot el domini de l'HD, uns 3 MB).
const SHRINK_FACTOR = 16;
const needsNewRead = (read: Bounds, view: Bounds) => !contains(read, view) || areaOf(view) * SHRINK_FACTOR < areaOf(read);
const sourceIdOf = (layerId: string) => `${layerId}-src`;

// Capes vives per nivell: la que es veu, la que carrega i una hora anterior (l'animació torna a començar). Les
// d'una zona llegida anterior es treuen tan aviat com la nova ja es veu.
const MAX_LIVE_PER_TIER = 3;

export interface SurfaceTempStatus {
  state: 'off' | 'loading' | 'ready' | 'error';
  /** Model de la capa de sobre que es veu (l'HD si n'hi ha). */
  label: string | null;
  /** Hora vàlida que es veu (segons). */
  validSec: number | null;
}

export interface SurfaceTempLayer extends SurfaceTempStatus {
  /** Temperatura en un punt, de la capa que s'hi veu (l'HD si en té dada; si no, el global). Vegeu MapProbeSample. */
  sampleAt: (lat: number, lon: number) => Promise<MapProbeSample>;
}

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  enabled: boolean;
  lat: number;
  lon: number;
  /** Fotograma del radar que es veu (segons); null abans de tenir-ne: llavors, ara. */
  frameTimestamp: number | null;
  /** A 2 m («surface»), a 850 hPa («mid») o a 500 hPa («upper»). */
  level?: TempLevel;
}

export function useSurfaceTemperature({ mapRef, styleReadyRef, webglKey, enabled, lat, lon, frameTimestamp, level = 'surface' }: Params): SurfaceTempLayer {
  // Estat de la capa mentre és activa (amb la capa apagada, sempre OFF_STATUS).
  const [status, setStatus] = useState<SurfaceTempStatus>({ state: 'loading', label: null, validSec: null });
  const [libReady, setLibReady] = useState(false);
  // Hores de cada model, per domini (null: no s'han pogut llegir), i de quins models són (la clau de models): en
  // canviar de nivell o de lloc, fins que arriben les dels models nous, les capes que es veuen no es toquen.
  const [latest, setLatest] = useState<{ key: string; byDomain: Record<string, SpatialLatest | null> } | null>(null);
  const [viewVersion, setViewVersion] = useState(0);
  // Zona que llegeix la biblioteca (vista + marge) i el seu número: canvia quan la vista en surt.
  const readRef = useRef<{ bounds: Bounds; area: number } | null>(null);

  // Capa que es veu i capes vives de cada nivell (ordre d'arribada).
  const shownRef = useRef<Record<Tier, string | null>>({ global: null, hd: null });
  const liveRef = useRef<Record<Tier, string[]>>({ global: [], hd: [] });
  const libRef = useRef<{ om: OmLib; adapter: OmAdapter } | null>(null);
  // Fonts que ja han rebut alguna rajola. Mapbox dona per carregada una font que encara no n'ha demanat cap (just
  // després d'afegir-la): sense això, l'hora nova substituiria la vella abans de tenir res a dibuixar.
  const tileSeenRef = useRef<Set<string>>(new Set());
  // De cada capa viva: el fitxer (amb la variable, com el demana la biblioteca), el model i l'hora. Per llegir el valor
  // d'un punt (sampleAt) de les dades que ja pinten els colors.
  const layerMetaRef = useRef<globalThis.Map<string, TempLayerRef>>(new globalThis.Map());

  const models = surfaceTempModelsKey(lat, lon, level);

  // Mapa nou (pèrdua de context WebGL): les capes ja no hi són.
  useEffect(() => {
    shownRef.current = { global: null, hd: null };
    liveRef.current = { global: [], hd: [] };
    tileSeenRef.current.clear();
    layerMetaRef.current.clear();
  }, [webglKey]);

  // 1. Biblioteca i hores dels models, només amb la capa activa.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const { global, coarse, hd } = models.value;
    // El global fi és imprescindible; sense el gruixut o l'HD, es dibuixa el que hi hagi. A 500 hPa, el global és el
    // gruixut: només se'n demanen les hores una vegada.
    const optional = [coarse, hd].filter((m): m is SurfaceTempModel => m !== null && m.domain !== global.domain);
    const key = models.key;
    Promise.all([
      loadLib(),
      loadLatest(global.domain),
      Promise.all(optional.map((m) => loadLatest(m.domain).catch(() => null)))
    ])
      .then(([lib, globalLatest, optionalLatest]) => {
        if (cancelled) return;
        libRef.current = lib;
        setLibReady(true);
        setLatest({
          key,
          byDomain: Object.fromEntries([[global.domain, globalLatest], ...optional.map((m, i) => [m.domain, optionalLatest[i]])])
        });
      })
      .catch((e) => {
        console.warn('[Temperatura superfície] No s\'ha pogut carregar:', e);
        if (!cancelled) setStatus({ state: 'error', label: null, validSec: null });
      });
    return () => { cancelled = true; };
  }, [enabled, models.key, models.value]);

  // 2. Lectura limitada a la vista: la biblioteca només baixa la zona que es veu (amb marge). Les rajoles que ja
  //    tenia una capa no es tornen a demanar: si la vista surt de la zona llegida (o s'hi acosta molt), cal una
  //    capa nova (efecte 3), que substitueix l'anterior quan ja és a punt. Moure's una mica no en crea cap.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!enabled || !libReady || !map || !lib) return;
    const sync = () => {
      const b = map.getBounds();
      if (!b) return;
      const view: Bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
      const read = readRef.current;
      if (!read || needsNewRead(read.bounds, view)) {
        const bounds = paddedBounds(view);
        readRef.current = { bounds, area: (read?.area ?? 0) + 1 };
        lib.om.updateCurrentBounds(bounds);
      }
      setViewVersion((v) => v + 1);
    };
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [enabled, libReady, mapRef, webglKey]);

  // 3. Capes de l'hora del fotograma.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;

    const removeLayer = (layerId: string) => {
      if (!map) return;
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        const src = sourceIdOf(layerId);
        if (map.getSource(src)) map.removeSource(src);
        tileSeenRef.current.delete(src);
        layerMetaRef.current.delete(layerId);
      } catch (e) {
        console.warn(`[Temperatura superfície] Error traient ${layerId}:`, e);
      }
    };

    if (!enabled) {
      (['global', 'hd'] as Tier[]).forEach((tier) => liveRef.current[tier].forEach(removeLayer));
      shownRef.current = { global: null, hd: null };
      liveRef.current = { global: [], hd: [] };
      return;
    }
    const readArea = readRef.current?.area;
    const b = map?.getBounds();
    // Amb les hores d'uns altres models (just després de canviar de nivell), encara no: les capes d'ara fan de pont.
    if (!map || !lib || !latest || latest.key !== models.key || !b || readArea === undefined || !styleReadyRef.current || !map.getLayer(Z_LAYERS.PIS_4B_OUTLINES)) return;

    const atSec = frameTimestamp ?? Date.now() / 1000;
    const tiers = surfaceTempTiersFor(models.value, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    const metaOf = (model: SurfaceTempModel | null) => (model ? latest.byDomain[model.domain] ?? null : null);
    const variable = TEMP_LEVEL_VARIABLE[level];
    const layerSuffix = layerSuffixOf(level, readArea);
    const hdCoversView = tiers.hd !== null && metaOf(tiers.hd) !== null && viewInsideDomain(lib.om, tiers.hd.domain, map);

    // Què toca veure a cada nivell (null: res).
    const wanted: Record<Tier, { model: SurfaceTempModel; layerId: string; url: string; valid: string } | null> = { global: null, hd: null };
    const pick = (tier: Tier, model: SurfaceTempModel | null) => {
      const meta = metaOf(model);
      if (!model || !meta) return;
      const valid = nearestValidTime(meta.valid_times, atSec);
      if (!valid) return;
      wanted[tier] = { model, layerId: layerIdOf(tier, level, model.domain, valid, readArea), url: spatialFileUrl(model.domain, meta.reference_time, valid), valid };
    };
    pick('hd', tiers.hd);
    if (!hdCoversView || !wanted.hd) {
      pick('global', tiers.global);
      // Sense el global gruixut (o sense aquesta hora), el fi.
      if (!wanted.global) pick('global', models.value.global);
    }

    const isReady = (layerId: string) => {
      const src = sourceIdOf(layerId);
      if (!tileSeenRef.current.has(src)) return false;
      try { return map.isSourceLoaded(src); } catch { return false; }
    };
    const settled = (tier: Tier) => {
      const w = wanted[tier];
      return w !== null && shownRef.current[tier] === w.layerId && isReady(w.layerId);
    };

    // Un nivell que ja no cal (l'HD de lluny, el global quan l'HD cobreix la vista) s'amaga quan l'altre ja és a
    // punt: mentrestant fa de pont i el mapa no es queda en blanc.
    // Fora les capes que ja no serveixen: les d'una zona llegida anterior (només tenen dades d'allà) o de l'altre nivell
    // i, de la resta, les més velles. Mai la que es veu ni la que es vol.
    const prune = (tier: Tier) => {
      const live = liveRef.current[tier];
      const keep = (id: string) => id === shownRef.current[tier] || id === wanted[tier]?.layerId;
      const drop = (idx: number) => {
        removeLayer(live[idx]);
        live.splice(idx, 1);
      };
      for (let i = live.length - 1; i >= 0; i--) {
        if (!keep(live[i]) && !live[i].endsWith(layerSuffix)) drop(i);
      }
      while (live.length > MAX_LIVE_PER_TIER) {
        const idx = live.findIndex((id) => !keep(id));
        if (idx < 0) break;
        drop(idx);
      }
    };

    const hideUnwanted = () => {
      (['global', 'hd'] as Tier[]).forEach((tier) => {
        if (wanted[tier]) return;
        const other: Tier = tier === 'global' ? 'hd' : 'global';
        if (wanted[other] && !settled(other)) return;
        const shown = shownRef.current[tier];
        if (shown && map.getLayer(shown)) map.setPaintProperty(shown, 'raster-opacity', 0.000001);
        shownRef.current[tier] = null;
        prune(tier);
      });
    };

    const show = (tier: Tier, layerId: string) => {
      map.setPaintProperty(layerId, 'raster-opacity', SURFACE_TEMP_OPACITY);
      const previous = shownRef.current[tier];
      shownRef.current[tier] = layerId;
      if (previous && previous !== layerId && map.getLayer(previous)) map.setPaintProperty(previous, 'raster-opacity', 0.000001);
      prune(tier);
    };

    const updateStatus = () => {
      const top = wanted.hd ?? wanted.global;
      if (!top) {
        setStatus({ state: 'error', label: null, validSec: null });
        return;
      }
      const tier: Tier = wanted.hd ? 'hd' : 'global';
      const ready = shownRef.current[tier] === top.layerId && isReady(top.layerId);
      setStatus({ state: ready ? 'ready' : 'loading', label: top.model.label, validSec: Date.parse(top.valid) / 1000 });
    };

    // Canvi de nivell: el que es veia de l'altre s'amaga de seguida, sense fer de pont. Un pont barrejaria colors de
    // dos nivells (l'HD de 2 m damunt la de 500 hPa, on el mateix color vol dir 30 graus menys) amb la llegenda del
    // nou. El nivell nou surt a mesura que arriba, com en encendre la capa.
    (['global', 'hd'] as Tier[]).forEach((tier) => {
      const shown = shownRef.current[tier];
      if (!shown || layerMetaRef.current.get(shown)?.level === level) return;
      if (map.getLayer(shown)) map.setPaintProperty(shown, 'raster-opacity', 0.000001);
      shownRef.current[tier] = null;
    });

    (['global', 'hd'] as Tier[]).forEach((tier) => {
      const w = wanted[tier];
      if (!w) return;
      if (!map.getLayer(w.layerId)) {
        try {
          const omUrl = `om://${w.url}?variable=${variable}`;
          map.addSource(sourceIdOf(w.layerId), lib.adapter.createRasterSource(omUrl, { tileSize: 512 }) as unknown as Parameters<Map['addSource']>[1]);
          layerMetaRef.current.set(w.layerId, { omUrl, label: w.model.label, validSec: Date.parse(w.valid) / 1000, level });
          // L'HD just sota les línies de costa; el global, sota la primera capa HD que hi hagi.
          const firstHd = tier === 'global' ? liveRef.current.hd.find((id) => map.getLayer(id)) : undefined;
          map.addLayer({
            id: w.layerId,
            type: 'raster',
            source: sourceIdOf(w.layerId),
            paint: { 'raster-opacity': 0.000001, 'raster-opacity-transition': { duration: 0, delay: 0 }, 'raster-fade-duration': 0 }
          }, firstHd ?? Z_LAYERS.PIS_4B_OUTLINES);
          liveRef.current[tier].push(w.layerId);
        } catch (e) {
          console.warn(`[Temperatura superfície] Error afegint ${w.layerId}:`, e);
          return;
        }
      }
      if (shownRef.current[tier] !== w.layerId && (isReady(w.layerId) || !shownRef.current[tier])) show(tier, w.layerId);
    });
    hideUnwanted();
    updateStatus();

    // Quan la que es vol acaba de carregar, substitueix la que es veia.
    const onData = (e: MapSourceDataEvent) => {
      if (e.tile && e.sourceId?.startsWith(LAYER_PREFIX)) tileSeenRef.current.add(e.sourceId);
      (['global', 'hd'] as Tier[]).forEach((tier) => {
        const w = wanted[tier];
        if (!w || e.sourceId !== sourceIdOf(w.layerId) || !isReady(w.layerId)) return;
        if (shownRef.current[tier] !== w.layerId) show(tier, w.layerId);
        hideUnwanted();
        updateStatus();
      });
    };
    const onIdle = () => updateStatus();
    map.on('sourcedata', onData);
    map.on('idle', onIdle);
    return () => {
      map.off('sourcedata', onData);
      map.off('idle', onIdle);
    };
  }, [enabled, latest, libReady, frameTimestamp, viewVersion, webglKey, models.key, models.value, level, mapRef, styleReadyRef]);

  // El valor d'un punt: de les dades que la biblioteca ja té per pintar la capa que es veu (0,1 ms, sense baixar res).
  const sampleAt = useCallback(async (pLat: number, pLon: number): Promise<MapProbeSample> => {
    const lib = libRef.current;
    if (!lib) return undefined;
    const layers = (['hd', 'global'] as Tier[])
      .map((tier) => shownRef.current[tier])
      .map((id) => (id ? layerMetaRef.current.get(id) : undefined))
      .filter((m): m is TempLayerRef => m !== undefined);
    return sampleTemperature(layers, (omUrl) => lib.om.getValueFromLatLong(pLat, pLon, omUrl));
  }, []);

  const current = enabled ? status : OFF_STATUS;
  return useMemo(() => ({ ...current, sampleAt }), [current, sampleAt]);
}

const OFF_STATUS: SurfaceTempStatus = { state: 'off', label: null, validSec: null };

// Models per al lloc consultat i el nivell, amb una clau estable perquè els efectes no es tornin a executar a cada
// render.
const modelsCache = new globalThis.Map<string, ReturnType<typeof surfaceTempModelsFor>>();
function surfaceTempModelsKey(lat: number, lon: number, level: TempLevel) {
  const key = `${level}|${lat.toFixed(3)},${lon.toFixed(3)}`;
  let value = modelsCache.get(key);
  if (!value) {
    value = surfaceTempModelsFor(lat, lon, level);
    modelsCache.set(key, value);
  }
  return { key, value };
}

// L'HD cobreix tota la vista? Només ho sabem dir per a les graelles regulars (lat/lon); per a la resta, no, i
// llavors es dibuixa també el global a sota.
function viewInsideDomain(om: OmLib, domain: string, map: Map): boolean {
  const d = om.domainOptions.find((o) => o.value === domain);
  const g = d?.grid as { type?: string; latMin?: number; lonMin?: number; dx?: number; dy?: number; nx?: number; ny?: number } | undefined;
  const b = map.getBounds();
  if (!g || g.type !== 'regular' || g.latMin === undefined || g.lonMin === undefined || !g.dx || !g.dy || !g.nx || !g.ny || !b) return false;
  const latMax = g.latMin + g.dy * (g.ny - 1);
  const lonMax = g.lonMin + g.dx * (g.nx - 1);
  return b.getSouth() >= g.latMin && b.getNorth() <= latMax && b.getWest() >= g.lonMin && b.getEast() <= lonMax;
}
