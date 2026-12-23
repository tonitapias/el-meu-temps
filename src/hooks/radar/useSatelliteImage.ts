// src/hooks/radar/useSatelliteImage.ts
// Una imatge de satèl·lit a l'hora que es demana, fora de l'animació del radar: les de les últimes 24 hores, a l'hora que diu la
// barra (utils/satelliteHistory.ts), i el mosaic de Masses d'aire que envolta la de Meteosat (airmassRestSlot).
//
// L'hora nova es carrega amagada i substitueix la que es veu quan totes les seves tessel·les ja hi són: el mapa no es queda mai
// en blanc. Al mapa només hi ha la que es veu, la que es demana i les que es llegeixen per avançat en reproduir. Les hores per on
// es passa en arrossegar la barra es treuen, i amb la capa Mapbox en cancel·la les descàrregues; en tornar-hi, surten de la
// memòria del navegador (el servidor les dona per un any).
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Map, MapSourceDataEvent } from 'mapbox-gl';
import { satProxyBase } from '../../services/satProxyBase';
import { addHdRaster, HIDDEN_OPACITY, hdRasterSourceOf, isHdRasterLoaded, removeHdRaster, setHdRasterOpacity } from '../../utils/hdRaster';
import { Z_LAYERS } from '../../utils/radarPhysics';
import type { SatelliteTrack } from '../../utils/satelliteHistory';

const PREFIX = 'hd-image-';
/** De quin satèl·lit i de quin tipus. */
type ImageKind = Pick<SatelliteTrack, 'agency' | 'variant'>;
const layerIdOf = ({ agency, variant }: ImageKind, sec: number) => `${PREFIX}${agency}-${variant}-${sec}`;
const sourceIdOf = (layerId: string) => `${layerId}-src`;

interface Params {
  mapRef: MutableRefObject<Map | null>;
  styleReadyRef: MutableRefObject<boolean>;
  webglKey: number;
  enabled: boolean;
  /** Les imatges de quin satèl·lit; null mentre no se sap quina és l'última. */
  track: ImageKind | null;
  /** Hora de la imatge que es vol veure (segons). */
  atSec: number | null;
  /** Les que es llegeixen per avançat un cop es veu aquesta. */
  prefetchSecs: ReadonlyArray<number>;
}

export interface SatelliteImageStatus {
  state: 'off' | 'loading' | 'ready';
  /** Hora de la imatge que es veu: mentre carrega la que es demana, la d'abans. */
  shownSec: number | null;
}

interface Shown { id: string; sec: number; ready: boolean }

export function useSatelliteImage({ mapRef, styleReadyRef, webglKey, enabled, track, atSec, prefetchSecs }: Params): SatelliteImageStatus {
  const [shown, setShown] = useState<Shown | null>(null);
  // Capes que hi ha al mapa (id → hora i tipus d'imatge) i la que es veu.
  const liveRef = useRef(new globalThis.Map<string, { sec: number; variant: SatelliteTrack['variant'] }>());
  const shownIdRef = useRef<string | null>(null);
  // Fonts que ja han rebut alguna tessel·la, o que no en necessiten cap (mapa en repòs). Mapbox dona per carregada una font que
  // encara no n'ha demanat cap: sense això, la nova substituiria la vella abans de tenir res a dibuixar.
  const seenRef = useRef(new Set<string>());

  const wantedId = enabled && track && atSec !== null ? layerIdOf(track, atSec) : null;
  const prefetchKey = prefetchSecs.join(',');

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !wantedId || !track || atSec === null) return;
    const live = liveRef.current;
    const seen = seenRef.current;
    const ahead = prefetchKey ? prefetchKey.split(',').map(Number) : [];
    const keep = new Set([wantedId, ...ahead.map((sec) => layerIdOf(track, sec))]);

    const isReady = (id: string) => {
      const src = sourceIdOf(id);
      if (!live.has(id) || !seen.has(src)) return false;
      try { return isHdRasterLoaded(map, src); } catch { return false; }
    };
    const ensure = (sec: number) => {
      const id = layerIdOf(track, sec);
      if (live.has(id)) return;
      try {
        addHdRaster(map, { layerId: id, sourceId: sourceIdOf(id), variant: track.variant }, track.agency, sec, satProxyBase(), HIDDEN_OPACITY);
        live.set(id, { sec, variant: track.variant });
      } catch (e) {
        console.warn(`[Satèl·lit] Error afegint ${id}:`, e);
      }
    };
    const setOpacity = (id: string | null, opacity: number) => {
      const layer = id ? live.get(id) : undefined;
      if (id && layer) setHdRasterOpacity(map, id, layer.variant, opacity);
    };

    const sync = () => {
      if (!styleReadyRef.current || !map.getLayer(Z_LAYERS.PIS_5_HIGH_ATMOS)) return;
      ensure(atSec);
      const ready = isReady(wantedId);
      if (ready) {
        if (shownIdRef.current !== wantedId) {
          setOpacity(wantedId, 1);
          setOpacity(shownIdRef.current, HIDDEN_OPACITY);
          shownIdRef.current = wantedId;
        }
        ahead.forEach(ensure);
      }
      live.forEach((_, id) => {
        if (keep.has(id) || id === shownIdRef.current) return;
        removeImage(map, id);
        live.delete(id);
        seen.delete(sourceIdOf(id));
      });
      const id = shownIdRef.current;
      const layer = id ? live.get(id) : undefined;
      const next = id && layer ? { id, sec: layer.sec, ready: ready && id === wantedId } : null;
      setShown((prev) => (prev?.id === next?.id && prev?.ready === next?.ready ? prev : next));
    };

    const onData = (e: MapSourceDataEvent) => {
      const src = e.sourceId && hdRasterSourceOf(e.sourceId);
      if (!src?.startsWith(PREFIX)) return;
      if (e.tile) seen.add(src);
      if (src === sourceIdOf(wantedId)) sync();
    };
    // En repòs, tot el que feia falta ja ha arribat o ha fallat (o el mapa mira fora de la zona del satèl·lit).
    const onIdle = () => {
      live.forEach((_, id) => seen.add(sourceIdOf(id)));
      sync();
    };
    sync();
    map.on('sourcedata', onData);
    map.on('idle', onIdle);
    // Amb un mapa que encara es carrega (també després de perdre el context WebGL).
    map.on('load', sync);
    return () => {
      map.off('sourcedata', onData);
      map.off('idle', onIdle);
      map.off('load', sync);
    };
  }, [wantedId, track, atSec, prefetchKey, webglKey, mapRef, styleReadyRef]);

  // En tornar a les 2 h (o amb un mapa nou), fora les imatges del mapa i a començar de nou.
  useEffect(() => {
    if (!enabled) return;
    const map = mapRef.current;
    const live = liveRef.current;
    const seen = seenRef.current;
    return () => {
      if (map) live.forEach((_, id) => removeImage(map, id));
      live.clear();
      seen.clear();
      shownIdRef.current = null;
      setShown(null);
    };
  }, [enabled, webglKey, mapRef]);

  if (!enabled) return OFF;
  return {
    state: !wantedId ? 'off' : shown?.id === wantedId && shown.ready ? 'ready' : 'loading',
    shownSec: shown?.sec ?? null
  };
}

const OFF: SatelliteImageStatus = { state: 'off', shownSec: null };

function removeImage(map: Map, id: string) {
  try {
    removeHdRaster(map, id, sourceIdOf(id));
  } catch {
    /* un mapa ja destruït: les capes se n'han anat amb ell */
  }
}
