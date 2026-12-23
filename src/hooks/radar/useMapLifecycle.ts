import { useEffect, useRef, useState, useCallback, RefObject, MutableRefObject, Dispatch, SetStateAction } from 'react';
import mapboxgl from 'mapbox-gl';
import * as Sentry from '@sentry/react';
import {
  BaseLayerType,
  BaseLayerConfig,
  Overlays,
  computeNightFeatures,
  getNightOpacityExp,
  getBlackMarbleOpacityExp,
  MAPBOX_DEM_URL,
  getNasaFiresWmsUrl,
  getNasaFiresOpacityExp,
  NASA_REAL_FULL_OPACITY_ZOOM,
  Z_LAYERS,
  MAPBOX_COUNTRIES_URL,
  COUNTRY_OUTLINE_FILTER,
  showsCountryOutlines,
  radarOpeningZoom
} from '../../utils/radarPhysics';
import {
  MAPBOX_GLYPHS_URL,
  MAPBOX_STREETS_URL,
  PLACE_LABEL_SOURCE_LAYER,
  PLACE_LABEL_FILTER,
  buildPlaceLabelLayout,
  buildPlaceLabelPaint,
  getPlaceLabelColors
} from '../../utils/mapLabels';
import type { Language } from '../../translations';
import { mapboxUiStrings } from '../../utils/mapboxLocale';
import { getSatProxyBase, onSatProxyBaseChange, recheckSatProxy, satProxyBase } from '../../services/satProxyBase';
import { retargetTileSources, tileSourceUsesBase } from '../../utils/tileSourceRetarget';
import { createNasaTrueColorSource, NASA_TRUECOLOR_SOURCE_ID } from '../../utils/nasaTrueColorSource';
import { settleLightMap } from '../../utils/lightMap';
import { fixTileSeams } from '../../utils/tileSeams';

// --- CIRURGIA: FORAT NEGRE PER A CANCEL·LACIÓ DE XARXA ---
const TRANSPARENT_PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// Dues pèrdues de context WebGL en menys d'aquesta estona: el dispositiu no pot amb el mapa. Tornar-lo a crear sol
// tornaria a fer caure la gràfica. Chrome, després de dues caigudes, no torna a donar WebGL a la pàgina fins al cap
// d'uns dos minuts («Web page caused context loss and was blocked»), tampoc si l'app es recarrega ella mateixa (mesurat
// el 23/12/2026): per això l'avís demana esperar i tornar-ho a provar.
const CONTEXT_LOSS_REPEAT_MS = 60_000;

// Mapa lleuger (utils/lightMap.ts): tessel·les que ja no es veuen i es guarden per si s'hi torna, per capa. De fàbrica són cinc
// pantalles: en allunyar-se, les d'abans (uns 1,3 MB cadascuna) s'hi quedaven.
const LIGHT_MAX_TILE_CACHE = 4;

// Tipatge propi per a l'esdeveniment d'error de Mapbox GL (evita els
// dobles casts `as unknown as X` que hi havia abans).
interface MapboxTileError {
  status?: number;
  message?: string;
}

interface MapboxErrorEventLike {
  error?: MapboxTileError;
  sourceId?: string;
}

// Arguments d'executeSync (vegeu syncLayersState).
type SyncArgs = [Overlays, BaseLayerType, (index: number) => void, number, number];

interface UseMapLifecycleProps {
  mapContainerRef: RefObject<HTMLDivElement | null>;
  lat: number;
  lon: number;
  activeBaseLayer: BaseLayerType;
  BASE_LAYERS: Record<BaseLayerType, BaseLayerConfig>;
  overlaysRef: MutableRefObject<Overlays>;
  /** Les capes que ha triat l'usuari, sense el satèl·lit que l'app posa als «Núvols»: les del zoom d'obertura. */
  chosenOverlaysRef: MutableRefObject<Overlays>;
  /** Zoom màxim en obrir el mapa, a més del de les capes (radarOpeningZoom): el del jet, al mapa de vent. */
  openingZoomCapRef?: MutableRefObject<number | null>;
  setShowLayerMenu: Dispatch<SetStateAction<boolean>>;
  syncAtmosphere: () => void;
  syncLighting: (timestampMs: number | null) => void;
  fetchRadarData: (force?: boolean) => void;
  // Idioma dels noms de països a la capa d'etiquetes. Es llegeix en crear el
  // mapa: el selector d'idioma és fora del modal del radar, i el mapa es
  // destrueix en tancar-lo.
  lang: Language;
}

export function useMapLifecycle({
  mapContainerRef,
  lat,
  lon,
  activeBaseLayer,
  BASE_LAYERS,
  overlaysRef,
  chosenOverlaysRef,
  openingZoomCapRef,
  setShowLayerMenu,
  syncAtmosphere,
  syncLighting,
  fetchRadarData,
  lang
}: UseMapLifecycleProps) {

  const mapRef = useRef<mapboxgl.Map | null>(null);
  const [webglKey, setWebglKey] = useState(0);
  // El mapa s'ha aturat i no es torna a crear sol: el navegador no dona WebGL, o la gràfica ha caigut dos cops seguits.
  const [mapStopped, setMapStopped] = useState(false);
  const mapStoppedRef = useRef(false);
  const lastContextLossRef = useRef<number | null>(null);

  // Tallafocs de Risc Zero per condicions de cursa i desmuntatge
  const isMountedRef = useRef<boolean>(true);
  const syncPendingRef = useRef<boolean>(false);
  const pendingSyncArgsRef = useRef<SyncArgs | null>(null);

  // CORRECCIÓ (deadlock LibreWXR caigut): `map.isStyleLoaded()` requereix
  // que TOTES les fonts de tessel·les del mapa hagin acabat de carregar, no
  // només les que ens interessen. Una tessel·la penjada per sempre (mai
  // resol ni falla — símptoma exacte d'una caiguda de LibreWXR/RainViewer)
  // deixa `isStyleLoaded()` a `false` per sempre, i `map.once('idle', ...)`
  // tampoc dispara mai més perquè reavalua la mateixa condició. Aquest flag
  // es marca `true` UNA sola vegada dins de `map.on('load', ...)`, que
  // Mapbox garanteix que dispara exactament un cop per instància de mapa
  // independentment de si fonts afegides més tard es pengen.
  const styleReadyRef = useRef<boolean>(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // PERF (fluïdesa): RadarMap passa syncAtmosphere/syncLighting com a
  // fletxes noves a cada render (useAstroEngine, que les crea, necessita el
  // mapRef d'aquest hook i es crida després). Si executeSync en depengués,
  // canviaria a cada render i l'efecte de sincronització de RadarMap faria
  // una sincronització completa (setFog, setTerrain, totes les capes) a cada
  // tick de l'animació, anul·lant el camí lleuger d'applyFrameVisibility. Es
  // guarden en refs i sempre es crida la versió més recent.
  const syncAtmosphereRef = useRef(syncAtmosphere);
  const syncLightingRef = useRef(syncLighting);
  useEffect(() => {
    syncAtmosphereRef.current = syncAtmosphere;
    syncLightingRef.current = syncLighting;
  });

  // El Hook de Cicle de Vida s'encarrega d'instanciar i destruir.
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current || mapStoppedRef.current) return;

    styleReadyRef.current = false;
    // Un `once('load')` pendent del mapa anterior (destruït per pèrdua de
    // context WebGL) ja no dispararà mai: sense això syncLayersState no
    // tornaria a programar cap sincronització en el mapa nou.
    syncPendingRef.current = false;
    pendingSyncArgsRef.current = null;

    const stopMap = () => {
      mapStoppedRef.current = true;
      setMapStopped(true);
    };

    const lightMap = settleLightMap();
    const createMap = () => new mapboxgl.Map({
      container,
      // `glyphs`: tipografies per a la capa vectorial d'etiquetes (symbol).
      style: { version: 8, glyphs: MAPBOX_GLYPHS_URL, sources: {}, layers: [] },
      center: [lon, lat],
      // z7, z5 si s'obre amb un satèl·lit HD o les masses d'aire d'alçada, o z4 amb la temperatura a 500 hPa
      // (radarPhysics.ts); z3 si s'obre el mapa de vent amb el corrent en jet.
      zoom: Math.min(radarOpeningZoom(chosenOverlaysRef.current), openingZoomCapRef?.current ?? Infinity),
      attributionControl: false,
      // Botons de zoom i d'ubicació, nom del mapa i logo en l'idioma de l'app: sense, en anglès (vegeu mapboxLocale.ts).
      locale: mapboxUiStrings(lang),
      maxZoom: 18,
      minZoom: 2,
      fadeDuration: 0,
      projection: { name: lightMap ? 'mercator' : 'globe' },
      ...(lightMap ? { maxTileCacheSize: LIGHT_MAX_TILE_CACHE } : {}),
      antialias: false,

      transformRequest: (url, resourceType) => {
        if (resourceType === 'Tile' && url.includes('/lightning/') && !overlaysRef.current.lightning) {
          return { url: TRANSPARENT_PIXEL };
        }
        if (resourceType === 'Tile' && url.includes('/hd/')) {
          const currentOverlays = overlaysRef.current;
          const isGoes = url.includes('/hd/goes/') || url.includes('/hd/gibs/v1/goes/');
          const isMeteosat = url.includes('/hd/meteosat/') || url.includes('/hd/mtg/');
          const isHimawari = url.includes('/hd/himawari/') || url.includes('/hd/gibs/v1/himawari/');

          if (
            (isGoes && !currentOverlays.hdGoes) ||
            (isMeteosat && !currentOverlays.hdMeteosat) ||
            (isHimawari && !currentOverlays.hdHimawari)
          ) {
            return { url: TRANSPARENT_PIXEL };
          }
        }
        return { url };
      }
    });
    // Sense WebGL, el constructor de Mapbox llança un error. Passa després d'una caiguda de la gràfica, quan el
    // navegador ja no en dona més. Dins d'un efecte, l'error pujava fins a l'ErrorBoundary de tota l'app: per un mapa que
    // no es podia dibuixar, l'app sencera quedava a la pantalla «Torna a carregar». Ara només s'atura el mapa.
    let map: mapboxgl.Map;
    try {
      map = createMap();
    } catch (e) {
      console.error("[WebGL] No s'ha pogut crear el mapa:", e);
      Sentry.captureException(e, { tags: { service: 'RadarMap', type: 'webgl_init' } });
      stopMap();
      return;
    }
    mapRef.current = map;
    fixTileSeams(map);

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-left');

    map.addControl(
      new mapboxgl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: false,
        showUserHeading: false
      }),
      'top-left'
    );

    // CORRECCIÓ (Fase 3): abans, tant si l'error era "esperat" (404/font
    // volàtil) com si NO ho era, la funció acabava igual: en silenci total,
    // sense ni un console.error. Qualsevol fallada real de Mapbox GL
    // (style corromput, token invàlid, tile server caigut de veritat)
    // desapareixia sense deixar rastre. Ara només se silencien els casos
    // realment esperats; la resta es reporta.
    map.on('error', (e) => {
      const errorEvent = e as unknown as MapboxErrorEventLike;
      const mapError = errorEvent.error;
      const status = mapError?.status;
      const message = mapError?.message?.toLowerCase() ?? '';

      const is404 = status === 404 || message.includes('404') || message.includes('not found');
      const sourceId = errorEvent.sourceId;
      const isVolatileSource = !!sourceId && (sourceId.includes('nasa') || sourceId.includes('sat-') || sourceId.includes('rad-') || sourceId.includes('hd-') || sourceId.includes('ltg-'));

      // Una tessel·la del worker de satèl·lit que no arriba (sense estat HTTP: connexió tallada o refusada, no una
      // imatge malmesa): potser un bloqueig ha començat amb el radar obert. recheckSatProxy() en fa com a molt una
      // sonda cada 30 s, i si la reserva respon, les fonts s'hi passen (onSatProxyBaseChange, a sota).
      if (status === undefined && sourceId && !message.startsWith('could not load image')
        && tileSourceUsesBase(map, sourceId, satProxyBase())) {
        recheckSatProxy();
      }

      if (is404 || isVolatileSource) return; // Esperat: tessel·la fora de rang o font volàtil sense dades actuals

      console.error('[Mapbox GL] Error no controlat:', {
        status,
        message: mapError?.message,
        sourceId
      });
    });

    // Worker de satèl·lit (vegeu services/satProxyBase.ts): la tria d'adreça comença ara, abans que les capes la
    // necessitin (sovint ja és feta: els llamps del tauler), i les fonts es creen amb satProxyBase(). Si la tria
    // canvia (un bloqueig de LaLiga, o se n'acaba un), les fonts ja creades es reapunten d'un sol cop.
    void getSatProxyBase();
    const offSatProxyBase = onSatProxyBaseChange((from, to) => {
      retargetTileSources(map, from, to);
    });

    const handleTouchOrClick = () => setShowLayerMenu(false);
    map.on('mousedown', handleTouchOrClick);
    map.on('touchstart', handleTouchOrClick);

    // PERF (fluïdesa): 'move' dispara desenes de cops per segon durant
    // qualsevol pan/zoom/rotació i durant els flyTo automàtics (satèl·lits
    // HD, Terra de Nit, Relleu 3D...). syncAtmosphere() fa un map.setFog()
    // real a cada crida, que obliga Mapbox a recalcular l'estil atmosfèric
    // i repintar — sense throttle, arrossegar el mapa perdia framerate de
    // forma perceptible. Throttle amb cua (leading + trailing) perquè la
    // primera i la darrera posició d'un gest sempre quedin sincronitzades.
    const ATMOSPHERE_THROTTLE_MS = 200;
    const atmosphereThrottle = { last: 0, timer: null as ReturnType<typeof setTimeout> | null };
    const throttledSyncAtmosphere = () => {
      const now = Date.now();
      const elapsed = now - atmosphereThrottle.last;
      if (elapsed >= ATMOSPHERE_THROTTLE_MS) {
        atmosphereThrottle.last = now;
        syncAtmosphereRef.current();
      } else if (!atmosphereThrottle.timer) {
        atmosphereThrottle.timer = setTimeout(() => {
          atmosphereThrottle.timer = null;
          atmosphereThrottle.last = Date.now();
          syncAtmosphereRef.current();
        }, ATMOSPHERE_THROTTLE_MS - elapsed);
      }
    };
    map.on('move', throttledSyncAtmosphere);

    map.on('webglcontextlost', (e) => {
      e.originalEvent?.preventDefault();
      const now = Date.now();
      const repeated = lastContextLossRef.current !== null && now - lastContextLossRef.current < CONTEXT_LOSS_REPEAT_MS;
      lastContextLossRef.current = now;
      if (repeated) {
        console.warn('[WebGL] La gràfica ha tornat a caure de seguida. El mapa queda aturat.');
        stopMap();
      } else {
        console.warn("[WebGL] Memòria gràfica alliberada pel dispositiu. Ressuscitant motor...");
      }
      // També aturat: el contenidor nou i la neteja de l'efecte treuen el mapa caigut.
      setWebglKey(prev => prev + 1);
    });

    map.on('load', () => {
      if (!isMountedRef.current) return;

      try {
        syncAtmosphereRef.current();
        syncLightingRef.current(null);

        map.addSource('mapbox-dem', {
          type: 'raster-dem',
          url: MAPBOX_DEM_URL,
          tileSize: 512,
          maxzoom: 14
        });

        (Object.keys(BASE_LAYERS) as BaseLayerType[]).forEach((key) => {
          const config = BASE_LAYERS[key];
          const isBlackMarble = key === 'black_marble';

          map.addSource(`base-src-${key}`, {
            type: 'raster',
            tiles: [config.url],
            tileSize: 256,
            ...(isBlackMarble ? { maxzoom: 8 } : {}),
            attribution: config.attribution
          });

          map.addLayer({
            id: `base-layer-${key}`,
            type: 'raster',
            source: `base-src-${key}`,
            layout: { visibility: key === activeBaseLayer ? 'visible' : 'none' },
            paint: {
              'raster-opacity': key === activeBaseLayer ? (isBlackMarble ? getBlackMarbleOpacityExp(1) : 1) : 0.000001,
              'raster-fade-duration': 400
            }
          });
        });

        // --- ESTRATIGRAFIA RIGIDA --- (Instanciació en ordre PIS 1 -> PIS 6)
        map.addLayer({ id: Z_LAYERS.PIS_1_TOPO, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });
        map.addLayer({ id: Z_LAYERS.PIS_2_SURFACE, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });
        map.addLayer({ id: Z_LAYERS.PIS_3_LOW_ATMOS, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });
        map.addLayer({ id: Z_LAYERS.PIS_3B_HD_CLOUDS, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });

        const initialNightTime = Date.now();
        map.addSource('night-source', {
          type: 'geojson',
          // CORRECCIÓ (revisió Fase 3): Mapbox GL declara `data` amb un tipus
          // ancorat al paquet extern `geojson`, que no és resoluble en
          // aquest projecte. GeoFeatureCollection és estructuralment un
          // FeatureCollection<Polygon> vàlid; el cast de l'objecte sencer
          // via Parameters<> travessa aquesta frontera de tipus SENSE
          // anomenar cap namespace extern, per la qual cosa és robust
          // independentment de quina versió de @types/mapbox-gl /
          // @types/geojson hi hagi instal·lada.
          data: computeNightFeatures(initialNightTime)
        } as unknown as Parameters<typeof map.addSource>[1]);
        map.addLayer({
          id: Z_LAYERS.PIS_4_FILTER, // layer-night
          type: 'fill',
          source: 'night-source',
          layout: { visibility: overlaysRef.current.night ? 'visible' : 'none' },
          paint: {
            'fill-color': (activeBaseLayer === 'dark' || activeBaseLayer === 'black_marble') ? '#000000' : '#040714',
            'fill-opacity': getNightOpacityExp(activeBaseLayer === 'dark' || activeBaseLayer === 'black_marble')
          }
        });

        map.addLayer({ id: Z_LAYERS.PIS_4A_AIRMASS_REST, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });

        // Costa i fronteres de països, fines i translúcides: només amb les
        // imatges que tapen el mapa (showsCountryOutlines). Són el contorn dels
        // polígons de països de Mapbox (country-boundaries): dona la costa i
        // les fronteres en una sola capa. El contorn dels polígons d'aigua de
        // Streets hi afegia tots els rius i llacs de l'interior. Amagada no
        // baixa cap tessel·la.
        map.addSource('outline-src', { type: 'vector', url: MAPBOX_COUNTRIES_URL });
        map.addLayer({
          id: Z_LAYERS.PIS_4B_OUTLINES,
          type: 'line',
          source: 'outline-src',
          'source-layer': 'country_boundaries',
          filter: COUNTRY_OUTLINE_FILTER as mapboxgl.FilterSpecification,
          layout: { visibility: showsCountryOutlines(overlaysRef.current) ? 'visible' : 'none', 'line-join': 'round' },
          paint: {
            'line-color': 'rgba(255,255,255,0.55)',
            'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 6, 0.9, 10, 1.2]
          }
        });

        map.addLayer({ id: Z_LAYERS.PIS_5_HIGH_ATMOS, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });
        map.addLayer({ id: Z_LAYERS.PIS_5A_RAIN_NOW, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });
        map.addLayer({ id: Z_LAYERS.PIS_5B_LIGHTNING, type: 'background', paint: { 'background-color': 'transparent', 'background-opacity': 0 } });

        // Etiquetes vectorials de Mapbox (abans raster de CARTO, que ara
        // exigeix API key: veure utils/mapLabels.ts). Manté l'id
        // `layer-labels`, que és l'àncora per sota de la qual s'insereix el radar.
        map.addSource('labels-src', { type: 'vector', url: MAPBOX_STREETS_URL });
        map.addLayer({
          id: Z_LAYERS.PIS_6_UI, // layer-labels
          type: 'symbol',
          source: 'labels-src',
          'source-layer': PLACE_LABEL_SOURCE_LAYER,
          filter: PLACE_LABEL_FILTER,
          layout: buildPlaceLabelLayout(lang, overlaysRef.current.labels),
          paint: buildPlaceLabelPaint(activeBaseLayer === 'light' || activeBaseLayer === 'relief'),
        });

        fetchRadarData();
      } catch (e) {
        console.error("[Zero Risk] Fallada crítica carregant capes inicials:", e);
      } finally {
        // CORRECCIÓ: es marca fora del `try` perquè, si afegir les capes
        // inicials falla per algun motiu, l'estat "estil llest" no quedi
        // bloquejat a `false` per sempre — avui un throw aquí no impedeix
        // que `isStyleLoaded()` acabi sent `true` tot sol, i el nostre flag
        // ha de tolerar el mateix cas sense convertir-se en un deadlock nou.
        styleReadyRef.current = true;
      }
    });

    return () => {
      styleReadyRef.current = false;
      offSatProxyBase();
      if (atmosphereThrottle.timer) clearTimeout(atmosphereThrottle.timer);
      if (mapRef.current) {
        mapRef.current.off('move', throttledSyncAtmosphere);
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglKey]);

  /** Torna a provar de crear el mapa després d'aturar-se (el botó de l'avís). */
  const retryMap = useCallback(() => {
    mapStoppedRef.current = false;
    lastContextLossRef.current = null;
    setMapStopped(false);
    setWebglKey(prev => prev + 1);
  }, []);

  const executeSync = useCallback((
    currentOverlays: Overlays,
    currentActiveBase: BaseLayerType,
    applyFrameVisibility: (index: number) => void,
    currentFrameIndex: number,
    radarFramesLength: number
  ) => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !isMountedRef.current) return;

    try {
      syncAtmosphereRef.current();

      // NASA REAL (Injecció asíncrona sota els núvols)
      // CORRECCIÓ: abans es demanava una data fixa (avui-N) directament a
      // NASA GIBS. El buit de processament del mosaic "best available"
      // d'aquesta capa no és una funció suau de l'antiguitat: un dia
      // concret pot faltar mentre dies més recents O més antics estan
      // complets. Ara es passa pel worker meteo-sat-proxy, que prova una
      // finestra de dates (la més recent primer) per a cada tessel·la
      // concreta i cau a transparent si totes fallen — mateixa doctrina
      // "Risc Zero" que ja s'usa per a GOES/Meteosat/Himawari.
      // On el satèl·lit no hi va veure res (la foscor de l'hivern als pols),
      // GIBS hi posa negre: la font és pròpia i el torna transparent, perquè
      // s'hi vegi el mapa de fons (utils/nasaTrueColorSource.ts).
      if (currentOverlays.nasaReal && !map.getSource(NASA_TRUECOLOR_SOURCE_ID)) {
        map.addSource(NASA_TRUECOLOR_SOURCE_ID, createNasaTrueColorSource());
        map.addLayer({
          id: 'layer-nasa-real',
          type: 'raster',
          source: NASA_TRUECOLOR_SOURCE_ID,
          layout: { visibility: 'none' },
          paint: { 'raster-opacity': 0 }
        }, Z_LAYERS.PIS_3_LOW_ATMOS); // Estratigrafia: Sempre per sota dels núvols
      }

      // NASA FIRES (Injecció asíncrona sota els núvols)
      if (currentOverlays.nasaFires && !map.getSource('source-nasa-fires')) {
        map.addSource('source-nasa-fires', {
          type: 'raster',
          tiles: [getNasaFiresWmsUrl()],
          tileSize: 256,
        });
        map.addLayer({
          id: 'layer-nasa-fires',
          type: 'raster',
          source: 'source-nasa-fires',
          layout: { visibility: 'none' },
          paint: {
            'raster-opacity': 0,
            'raster-fade-duration': 400,
            'raster-resampling': 'nearest',
            'raster-contrast': 0.35,
            'raster-saturation': 0.8
          }
        }, Z_LAYERS.PIS_3_LOW_ATMOS);
      }

      if (map.getSource('mapbox-dem')) {
        if (currentOverlays.terrain3D) {
          map.setTerrain({ source: 'mapbox-dem', exaggeration: 1.5 });
        } else {
          map.setTerrain(null);
        }
      }

      if (map.getLayer('layer-nasa-fires')) {
        map.setLayoutProperty('layer-nasa-fires', 'visibility', currentOverlays.nasaFires ? 'visible' : 'none');
        map.setPaintProperty('layer-nasa-fires', 'raster-opacity', currentOverlays.nasaFires ? getNasaFiresOpacityExp(1) : 0);
      }

      if (map.getLayer('layer-nasa-real')) {
        map.setLayoutProperty('layer-nasa-real', 'visibility', currentOverlays.nasaReal ? 'visible' : 'none');
        // Sencera fins a z8 (el detall màxim que serveix el proxy) i
        // s'esvaeix fins a z10, on el mapa de fons ja té més detall. Abans
        // s'esvaïa entre z5,5 i z8 i la càmera s'havia d'allunyar fins a z3,2
        // per veure-la; ara es veu al zoom amb què s'obre el radar (z7).
        map.setPaintProperty('layer-nasa-real', 'raster-opacity', currentOverlays.nasaReal ? [
          'interpolate', ['linear'], ['zoom'],
          NASA_REAL_FULL_OPACITY_ZOOM, 1,
          NASA_REAL_FULL_OPACITY_ZOOM + 2, 0
        ] : 0);
      }

      (Object.keys(BASE_LAYERS) as BaseLayerType[]).forEach((key) => {
        const layerId = `base-layer-${key}`;
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', key === currentActiveBase ? 'visible' : 'none');

          let targetOpacity: number | mapboxgl.Expression = 0.000001;

          if (key === currentActiveBase) {
            // CORRECCIÓ: abans, amb `nasaReal` actiu, la capa base es
            // suprimia gairebé del tot (opacitat 0.000001) per sota de
            // zoom 8, precisament la zona on la càmera vola en activar
            // aquest overlay (useCameraFlight.ts). Com que els mosaics
            // de NASA GIBS sovint tenen tessel·les absents (404) a les
            // dates més recents, això deixava forats negres sense cap
            // imatge de fons visible. Ara la capa base es manté sempre
            // visible sota NASA: on la tessel·la de NASA carrega, la tapa
            // igualment (opacitat 1 a sobre); on falta, es veu el mapa
            // base en lloc d'un forat negre.
            if (key === 'black_marble') {
              targetOpacity = getBlackMarbleOpacityExp(1);
            } else {
              targetOpacity = 1;
            }
          }
          map.setPaintProperty(layerId, 'raster-opacity', targetOpacity);
        }
      });

      if (map.getLayer(Z_LAYERS.PIS_4_FILTER)) {
        map.setLayoutProperty(Z_LAYERS.PIS_4_FILTER, 'visibility', currentOverlays.night ? 'visible' : 'none');
        map.setPaintProperty(Z_LAYERS.PIS_4_FILTER, 'fill-color', (currentActiveBase === 'dark' || currentActiveBase === 'black_marble') ? '#000000' : '#040714');
        map.setPaintProperty(Z_LAYERS.PIS_4_FILTER, 'fill-opacity', getNightOpacityExp(currentActiveBase === 'dark' || currentActiveBase === 'black_marble'));
      }

      if (map.getLayer(Z_LAYERS.PIS_4B_OUTLINES)) {
        map.setLayoutProperty(Z_LAYERS.PIS_4B_OUTLINES, 'visibility', showsCountryOutlines(currentOverlays) ? 'visible' : 'none');
      }

      if (map.getLayer(Z_LAYERS.PIS_6_UI)) {
        map.setLayoutProperty(Z_LAYERS.PIS_6_UI, 'visibility', currentOverlays.labels ? 'visible' : 'none');
        const labelColors = getPlaceLabelColors(currentActiveBase === 'light' || currentActiveBase === 'relief');
        map.setPaintProperty(Z_LAYERS.PIS_6_UI, 'text-color', labelColors.text);
        map.setPaintProperty(Z_LAYERS.PIS_6_UI, 'text-halo-color', labelColors.halo);
      }

      if (radarFramesLength > 0) {
         applyFrameVisibility(currentFrameIndex);
      }

      map.triggerRepaint();
    } catch (error) {
      console.error("[Zero Risk] Error sincronitzant capes:", error);
    }
  }, [BASE_LAYERS]);

  // Gestor Anti-Race-Conditions
  const syncLayersState = useCallback((
    currentOverlays: Overlays,
    currentActiveBase: BaseLayerType,
    applyFrameVisibility: (index: number) => void,
    currentFrameIndex: number,
    radarFramesLength: number
  ) => {
    const map = mapRef.current;
    if (!map) return;

    if (styleReadyRef.current) {
      executeSync(currentOverlays, currentActiveBase, applyFrameVisibility, currentFrameIndex, radarFramesLength);
    } else {
      // Mentre el mapa no ha carregat, cada crida substitueix els arguments
      // pendents: si l'usuari canvia el mapa base o una capa abans del
      // 'load', la sincronització diferida ha d'aplicar l'últim estat, no el
      // de la primera crida (abans ho tapava que RadarMap tornava a
      // sincronitzar a cada render).
      pendingSyncArgsRef.current = [currentOverlays, currentActiveBase, applyFrameVisibility, currentFrameIndex, radarFramesLength];
      if (!syncPendingRef.current) {
        syncPendingRef.current = true;
        // CORRECCIÓ: `once('load', ...)` en lloc de `once('idle', ...)` —
        // 'load' dispara exactament un cop garantit, encara que una font
        // afegida després es quedi penjada per sempre (vegeu styleReadyRef).
        map.once('load', () => {
          syncPendingRef.current = false;
          const args = pendingSyncArgsRef.current;
          pendingSyncArgsRef.current = null;
          if (isMountedRef.current && args) executeSync(...args);
        });
      }
    }
  }, [executeSync]);

  return {
    mapRef,
    webglKey,
    styleReadyRef,
    syncLayersState,
    mapStopped,
    retryMap
  };
}