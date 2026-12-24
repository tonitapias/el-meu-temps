// src/hooks/radar/useSurfaceTemperature.ts
// Capa «Temperatura»: temperatura a 2 m del model, sota les línies de costa i el radar (al lloc de l'Airmass). Dues
// capes per hora: el global (ECMWF) a sota i, si el lloc consultat en té, l'HD de l'app a sobre. L'hora és la del
// model més propera al fotograma que es veu. En canviar d'hora, la nova es carrega amagada i només substitueix
// l'anterior quan ja és a punt: el mapa no es queda mai en blanc. En alçada, la de 850 o 500 hPa: només l'ECMWF de 0,25°
// (TempLevel, a utils/surfaceTemperature.ts), amb la seva paleta. En canviar de nivell, en canvi, el d'abans s'amaga
// de seguida: dos nivells no es barregen mai.
// L'hora és la del fotograma del radar o, amb la previsió a 6 dies, la de la seva barra: llavors diu quan ja es veu
// (readyAtSec), perquè la reproducció s'esperi, i llegeix per avançat les hores següents (prefetchSecs).
// També pinta la pluja prevista a 6 dies (el camp «rain», utils/rainForecast.ts). És transparent on no plou, i per això només
// en dibuixa un model: l'HD si cobreix tota la vista i, si no, el global. Amb tots dos, el global es veuria on l'HD diu sec.
// La biblioteca d'Open-Meteo (lector .om en WebAssembly + workers) es baixa només el primer cop que s'activa.
import { useCallback, useEffect, useMemo, useRef, useState, MutableRefObject } from 'react';
import type { Map, MapSourceDataEvent } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import { loadSpatialLatest as loadLatest } from './spatialLatest';
import type { ModelChain } from './usePlaceSeries';
import {
  HD_SPATIAL_DOMAIN,
  SURFACE_TEMP_OPACITY,
  TEMP_LEVEL_VARIABLE,
  nearestValidTime,
  spatialFileUrl,
  surfaceTempColorScale,
  surfaceTempModelsFor,
  surfaceTempTiersFor,
  viewAreaDeg2,
  type SpatialLatest,
  type SurfaceTempModel,
  type SurfaceTempModels,
  type TempLevel
} from '../../utils/surfaceTemperature';
import {
  RAIN_FINE_MAX_LAT_SPAN,
  RAIN_FORECAST_OPACITY,
  RAIN_FORECAST_VARIABLE,
  rainForecastColorScale,
  rainPeriodAt,
  type RainForecastTheme
} from '../../utils/rainForecast';
import { sampleRain, sampleTemperature, type MapProbeSample, type TempLayerRef } from '../../utils/mapProbe';
import { selectRegionalModel } from '../../constants/regionalModels';

/** El que pinta la capa: un nivell de la temperatura o la pluja prevista. */
export type ModelField = TempLevel | 'rain';
const FIELD_VARIABLE: Record<ModelField, string> = { ...TEMP_LEVEL_VARIABLE, rain: RAIN_FORECAST_VARIABLE };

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
          [TEMP_LEVEL_VARIABLE.upper]: surfaceTempColorScale('upper'),
          [RAIN_FORECAST_VARIABLE]: rainForecastColorScale()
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
const layerSuffixOf = (look: string, area: number) => `-${look}-a${area}`;
const layerIdOf = (tier: Tier, look: string, domain: string, valid: string, area: number) =>
  `${LAYER_PREFIX}${tier}-${domain}-${valid}${layerSuffixOf(look, area)}`;

/** L'hora d'un model per a un instant i, de la pluja, quantes hores porta el fitxer. */
const timeOf = (field: ModelField, meta: SpatialLatest, atSec: number): { valid: string; hours: number | null } | null => {
  if (field === 'rain') return rainPeriodAt(meta.valid_times, atSec);
  const valid = nearestValidTime(meta.valid_times, atSec);
  return valid ? { valid, hours: null } : null;
};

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

// Lectures per avançat que es recorden, per no repetir-les a cada pas de la reproducció. Només omplen la memòria de blocs de
// la biblioteca (8 MB): si ja n'han sortit quan toca veure l'hora, es tornen a baixar.
const MAX_PREFETCHED = 24;
// Amb una vista gran, una hora de l'HD són de 150 a 400 blocs: quatre per avançat no hi cabrien i es farien fora les unes a
// les altres. Llavors, dues.
const WIDE_VIEW_DEG2 = 40;
const WIDE_VIEW_AHEAD = 2;
const NO_SECS: ReadonlyArray<number> = [];

export interface SurfaceTempStatus {
  state: 'off' | 'loading' | 'ready' | 'error';
  /** Model de la capa de sobre que es veu (l'HD si n'hi ha). */
  label: string | null;
  /** Hora vàlida que es veu (segons). */
  validSec: number | null;
  /** De la pluja, quantes hores abans de validSec cobreix; de la temperatura, null. */
  hours: number | null;
}

export interface SurfaceTempLayer extends SurfaceTempStatus {
  /** L'hora demanada (frameTimestamp) quan ja es veu; null mentre es llegeix. */
  readyAtSec: number | null;
  /** Models de la capa, del més fi al global, i el que pinta els colors amb aquest zoom; null fins que se sap. */
  chain: ModelChain | null;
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
  /** Fotograma del radar que es veu, o hora de la previsió (segons); null abans de tenir-ne: llavors, ara. */
  frameTimestamp: number | null;
  /** La temperatura a 2 m («surface»), a 850 hPa («mid») o a 500 hPa («upper»), o la pluja prevista («rain»). */
  level?: ModelField;
  /** Colors de la pluja prevista, segons si el mapa és fosc o clar. */
  rainTheme?: RainForecastTheme;
  /** Hores que es llegeixen per avançat un cop es veu la d'ara. */
  prefetchSecs?: ReadonlyArray<number>;
  /**
   * Només es llegeix l'hora demanada (la previsió a 6 dies): les d'abans que encara carregaven es deixen córrer. Amb el
   * radar no, que passa una vegada i una altra per les mateixes dues o tres.
   */
  dropAbandoned?: boolean;
}

/** El que se sap de la capa i de què és: en canviar d'hora o de nivell, fins que es torna a mirar, és d'abans. */
interface LayerStatus extends SurfaceTempStatus { models: string; atSec: number | null }
const sameStatus = (a: LayerStatus, b: LayerStatus) =>
  a.state === b.state && a.label === b.label && a.validSec === b.validSec && a.hours === b.hours && a.models === b.models && a.atSec === b.atSec;

export function useSurfaceTemperature({ mapRef, styleReadyRef, webglKey, enabled, lat, lon, frameTimestamp, level = 'surface', rainTheme = 'dark', prefetchSecs = NO_SECS, dropAbandoned = false }: Params): SurfaceTempLayer {
  // Estat de la capa mentre és activa (amb la capa apagada, sempre OFF_STATUS).
  const [status, setStatusState] = useState<LayerStatus>({ state: 'loading', label: null, validSec: null, hours: null, models: '', atSec: null });
  const setStatus = useCallback((next: LayerStatus) => setStatusState((prev) => (sameStatus(prev, next) ? prev : next)), []);
  // El model que pinta els colors amb aquesta vista (sense mirar si té l'hora).
  const [topDomain, setTopDomain] = useState<string | null>(null);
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
        if (!cancelled) setStatus({ state: 'error', label: null, validSec: null, hours: null, models: key, atSec: null });
      });
    return () => { cancelled = true; };
  }, [enabled, models.key, models.value, setStatus]);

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
    const isRain = level === 'rain';
    const { hdCoversView: hdCovers, ...tiers } = tiersFor(level, models.value, lib.om, map, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    const metaOf = (model: SurfaceTempModel | null) => (model ? latest.byDomain[model.domain] ?? null : null);
    const variable = FIELD_VARIABLE[level];
    const look = isRain ? `rain-${rainTheme}` : level;
    const layerSuffix = layerSuffixOf(look, readArea);
    const hdCoversView = hdCovers && metaOf(tiers.hd) !== null;

    // Què toca veure a cada nivell (null: res).
    const wanted: Record<Tier, { model: SurfaceTempModel; layerId: string; url: string; valid: string; hours: number | null } | null> = { global: null, hd: null };
    const pick = (tier: Tier, model: SurfaceTempModel | null) => {
      const meta = metaOf(model);
      if (!model || !meta) return;
      const time = timeOf(level, meta, atSec);
      if (!time) return;
      wanted[tier] = { model, layerId: layerIdOf(tier, look, model.domain, time.valid, readArea), url: spatialFileUrl(model.domain, meta.reference_time, time.valid), ...time };
    };
    pick('hd', tiers.hd);
    if (!hdCoversView || !wanted.hd) {
      pick('global', tiers.global);
      // Sense aquest global (o sense aquesta hora: el de 9 km n'acaba tenint de 6 en 6), l'altre.
      if (!wanted.global) pick('global', tiers.global.domain === models.value.global.domain ? models.value.coarse : models.value.global);
    }
    setTopDomain((tiers.hd ?? tiers.global).domain);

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
      map.setPaintProperty(layerId, 'raster-opacity', isRain ? RAIN_FORECAST_OPACITY : SURFACE_TEMP_OPACITY);
      const previous = shownRef.current[tier];
      shownRef.current[tier] = layerId;
      if (previous && previous !== layerId && map.getLayer(previous)) map.setPaintProperty(previous, 'raster-opacity', 0.000001);
      prune(tier);
    };

    const updateStatus = () => {
      const top = wanted.hd ?? wanted.global;
      const of = { models: models.key, atSec: frameTimestamp };
      if (!top) {
        setStatus({ state: 'error', label: null, validSec: null, hours: null, ...of });
        return;
      }
      const tier: Tier = wanted.hd ? 'hd' : 'global';
      const ready = shownRef.current[tier] === top.layerId && isReady(top.layerId);
      // Mentre es llegeix una altra hora de pluja, el model i les hores que es diuen són els de la que encara es veu.
      const seen = isRain && !ready ? layerMetaRef.current.get(shownRef.current.hd ?? shownRef.current.global ?? '') : undefined;
      const said = seen ? { label: seen.label, validSec: seen.validSec, hours: seen.hours ?? null }
        : { label: top.model.label, validSec: Date.parse(top.valid) / 1000, hours: top.hours };
      setStatus({ state: ready ? 'ready' : 'loading', ...said, ...of });
    };

    // Les hores per on s'ha passat i que encara es llegien: sense la capa, la biblioteca en cancel·la la lectura. Si no,
    // en moure la barra se n'acumulaven cinc o sis alhora i la que es volia no arribava (vist el 23/12/2026).
    if (dropAbandoned) {
      (['global', 'hd'] as Tier[]).forEach((tier) => {
        liveRef.current[tier] = liveRef.current[tier].filter((id) => {
          if (id === shownRef.current[tier] || id === wanted[tier]?.layerId || isReady(id)) return true;
          removeLayer(id);
          return false;
        });
      });
    }

    // Canvi de nivell: el que es veia de l'altre s'amaga de seguida, sense fer de pont. Un pont barrejaria colors de
    // dos nivells (l'HD de 2 m damunt la de 500 hPa, on el mateix color vol dir 30 graus menys) amb la llegenda del
    // nou. El nivell nou surt a mesura que arriba, com en encendre la capa.
    (['global', 'hd'] as Tier[]).forEach((tier) => {
      const shown = shownRef.current[tier];
      if (!shown || layerMetaRef.current.get(shown)?.look === look) return;
      if (map.getLayer(shown)) map.setPaintProperty(shown, 'raster-opacity', 0.000001);
      shownRef.current[tier] = null;
    });

    (['global', 'hd'] as Tier[]).forEach((tier) => {
      const w = wanted[tier];
      if (!w) return;
      if (!map.getLayer(w.layerId)) {
        try {
          // La pluja dels fitxers és la suma de les hores que porta cada un: amb delta_time_hours, la biblioteca en fa mm/h.
          const omUrl = `om://${w.url}?variable=${variable}${w.hours !== null ? `&delta_time_hours=${w.hours}&dark=${rainTheme === 'dark'}` : ''}`;
          map.addSource(sourceIdOf(w.layerId), lib.adapter.createRasterSource(omUrl, { tileSize: 512 }) as unknown as Parameters<Map['addSource']>[1]);
          layerMetaRef.current.set(w.layerId, {
            omUrl, label: w.model.label, validSec: Date.parse(w.valid) / 1000, look, ...(level !== 'rain' ? { level } : { hours: w.hours ?? 1 })
          });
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
      // Amb el mapa buit, la capa surt a mesura que arriba. La pluja, no si encara es veu la de l'altre model: serien dues hores
      // barrejades.
      const nothingShown = !shownRef.current[tier] && !(isRain && shownRef.current[tier === 'hd' ? 'global' : 'hd']);
      if (shownRef.current[tier] !== w.layerId && (isReady(w.layerId) || nothingShown)) show(tier, w.layerId);
    });
    hideUnwanted();
    // També les que ja s'havien vist: si la que es vol triga, no passen per show(), que és qui en posa el límit.
    prune('global');
    prune('hd');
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
  }, [enabled, latest, libReady, frameTimestamp, viewVersion, webglKey, models.key, models.value, level, rainTheme, dropAbandoned, mapRef, styleReadyRef, setStatus]);

  // 4. Els blocs dels fitxers, a la memòria de la biblioteca. De l'hora que es demana, tots de cop (la capa els demana de deu
  //    en deu i no se'n podrien ajuntar gaires, vegeu omRangeFetch.ts). I, un cop es veu, de les hores següents: en
  //    arribar-hi, la capa es pinta sense baixar res. No en crea cap capa: amb quatre hores per davant serien vuit fonts
  //    més al mapa. Les que ja no calen (pausa, una altra hora, una altra zona) es cancel·len.
  const isCurrent = enabled && status.models === models.key && status.atSec === frameTimestamp;
  const isReady = isCurrent && status.state === 'ready';
  const prefetchedRef = useRef<Set<string>>(new Set());
  const readingRef = useRef<globalThis.Map<string, AbortController>>(new globalThis.Map());
  const prefetchKey = prefetchSecs.join(',');
  useEffect(() => {
    const lib = libRef.current;
    const read = readRef.current;
    const map = mapRef.current;
    const reading = readingRef.current;
    const keepOnly = (keys: ReadonlySet<string>) => reading.forEach((controller, key) => {
      if (keys.has(key)) return;
      reading.delete(key);
      controller.abort();
    });
    const b = map?.getBounds();
    if (!enabled || !map || !lib || !read || !b || !latest || latest.key !== models.key) {
      keepOnly(new Set());
      return;
    }
    const view: Bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const { hdCoversView, ...tiers } = tiersFor(level, models.value, lib.om, map, view);
    const done = prefetchedRef.current;
    const { omFileReader } = lib.om.getProtocolInstance(lib.om.appOmProtocolSettings);
    // La zona que llegiran les capes: la nostra, que la biblioteca eixampla fins a la quadrícula de rajoles
    // (updateCurrentBounds). Amb la nostra, a cada hora faltava per baixar gairebé la meitat (mesurat el 23/12/2026).
    const bounds = lib.om.currentBounds ?? read.bounds;
    type FileRead = { key: string; url: string; ranges: ReturnType<OmLib['getRanges']> };
    const fileOf = (model: SurfaceTempModel | null, sec: number): FileRead | null => {
      const meta = model && latest.byDomain[model.domain];
      const valid = meta ? timeOf(level, meta, sec)?.valid : null;
      const grid = model && lib.om.domainOptions.find((d) => d.value === model.domain)?.grid;
      if (!model || !meta || !valid || !grid) return null;
      const url = spatialFileUrl(model.domain, meta.reference_time, valid);
      return { key: `${url}|${level}|${read.area}`, url, ranges: lib.om.getRanges(grid, bounds) };
    };
    const filesOf = (sec: number): FileRead[] => {
      const hd = fileOf(tiers.hd, sec);
      return [hd, hd && hdCoversView ? null : fileOf(tiers.global, sec)].filter((f): f is FileRead => f !== null);
    };
    const start = ({ key, url, ranges }: FileRead) => {
      if (reading.has(key)) return;
      const controller = new AbortController();
      reading.set(key, controller);
      omFileReader.prefetchVariable(url, FIELD_VARIABLE[level], ranges, controller.signal)
        .then(() => {
          done.add(key);
          while (done.size > MAX_PREFETCHED) done.delete(done.values().next().value as string);
        })
        .catch(() => { /* cancel·lada, o ja es llegirà en arribar-hi */ })
        .finally(() => { if (reading.get(key) === controller) reading.delete(key); });
    };

    const now = filesOf(frameTimestamp ?? Date.now() / 1000);
    const ahead = (prefetchKey ? prefetchKey.split(',').map(Number) : [])
      .slice(0, viewAreaDeg2(view) > WIDE_VIEW_DEG2 ? WIDE_VIEW_AHEAD : undefined).flatMap(filesOf);
    keepOnly(new Set([...now, ...ahead].map((f) => f.key)));
    if (isReady) ahead.filter((f) => !done.has(f.key)).forEach(start);
    else now.forEach(start);
  }, [enabled, isReady, frameTimestamp, prefetchKey, latest, models.key, models.value, level, viewVersion, mapRef]);
  useEffect(() => {
    const reading = readingRef.current;
    return () => { reading.forEach((controller) => controller.abort()); reading.clear(); };
  }, []);

  // El valor d'un punt: de les dades que la biblioteca ja té per pintar la capa que es veu (0,1 ms, sense baixar res).
  const sampleAt = useCallback(async (pLat: number, pLon: number): Promise<MapProbeSample> => {
    const lib = libRef.current;
    if (!lib) return undefined;
    const layers = (['hd', 'global'] as Tier[])
      .map((tier) => shownRef.current[tier])
      .map((id) => (id ? layerMetaRef.current.get(id) : undefined))
      .filter((m): m is TempLayerRef => m !== undefined);
    const read = (omUrl: string) => lib.om.getValueFromLatLong(pLat, pLon, omUrl);
    return layers[0]?.hours !== undefined ? sampleRain(layers, read) : sampleTemperature(layers, read);
  }, []);

  const chain = useMemo<ModelChain | null>(() => {
    const { hd, global, coarse } = models.value;
    const domains = [...new Set([hd, global, coarse].flatMap((m) => (m ? [m.domain] : [])))];
    return enabled && topDomain && domains.includes(topDomain) ? { domains, from: topDomain } : null;
  }, [enabled, topDomain, models.value]);

  const { state, label, validSec, hours } = enabled ? status : OFF_STATUS;
  const readyAtSec = isReady ? frameTimestamp : null;
  return useMemo(() => ({ state, label, validSec, hours, readyAtSec, chain, sampleAt }), [state, label, validSec, hours, readyAtSec, chain, sampleAt]);
}

const OFF_STATUS: SurfaceTempStatus = { state: 'off', label: null, validSec: null, hours: null };

// Models per al lloc consultat i el nivell, amb una clau estable perquè els efectes no es tornin a executar a cada
// render.
const modelsCache = new globalThis.Map<string, ReturnType<typeof surfaceTempModelsFor>>();
function surfaceTempModelsKey(lat: number, lon: number, level: ModelField) {
  const key = `${level}|${lat.toFixed(3)},${lon.toFixed(3)}`;
  let value = modelsCache.get(key);
  if (!value) {
    // La pluja, dels mateixos models que la temperatura a 2 m.
    value = surfaceTempModelsFor(lat, lon, level === 'rain' ? 'surface' : level);
    modelsCache.set(key, value);
  }
  return { key, value };
}

/** Quins models es dibuixen amb aquesta vista i si l'HD la cobreix tota. De la pluja, l'HD només si la cobreix. */
function tiersFor(level: ModelField, models: SurfaceTempModels, om: OmLib, map: Map, view: Bounds) {
  const tiers = surfaceTempTiersFor(models, view);
  if (level !== 'rain') return { ...tiers, hdCoversView: tiers.hd !== null && viewInsideDomain(om, tiers.hd.domain, map) };
  // I només on l'app també el fa servir: a tocar de la vora del domini, un HD queda massa sec (l'AROME HD a Galícia).
  const center = selectRegionalModel((view[1] + view[3]) / 2, (view[0] + view[2]) / 2);
  const hd = tiers.hd && center && HD_SPATIAL_DOMAIN[center.id] === tiers.hd.domain && viewInsideOutline(om, tiers.hd.domain, view) ? tiers.hd : null;
  return { global: view[3] - view[1] <= RAIN_FINE_MAX_LAT_SPAN ? models.global : models.coarse, hd, hdCoversView: hd !== null };
}

// Contorn de cada domini (lon, lat), també dels que no van per paral·lels i meridians: el dona la biblioteca.
const outlines = new globalThis.Map<string, Array<[number, number]>>();
function outlineOf(om: OmLib, domain: string): Array<[number, number]> {
  let ring = outlines.get(domain);
  if (!ring) {
    const found = om.domainOptions.find((o) => o.value === domain);
    ring = found ? om.getDomainBoundary(found) : [];
    outlines.set(domain, ring);
  }
  return ring;
}
const insideRing = (ring: ReadonlyArray<readonly [number, number]>, lon: number, lat: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** Les cantonades de la vista i el mig de cada costat són dins del domini. */
function viewInsideOutline(om: OmLib, domain: string, [w, s, e, n]: Bounds): boolean {
  const ring = outlineOf(om, domain);
  const x = (w + e) / 2;
  const y = (s + n) / 2;
  return ring.length > 3 && ([[w, s], [x, s], [e, s], [e, y], [e, n], [x, n], [w, n], [w, y]] as const).every(([lon, lat]) => insideRing(ring, lon, lat));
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
