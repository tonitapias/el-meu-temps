import { useEffect, useRef, MutableRefObject, useCallback } from 'react';
import type { Map } from 'mapbox-gl';
import { BaseLayerType, Overlays, HD_BOUNDS, NASA_REAL_FULL_OPACITY_ZOOM, COARSE_CLOUDS_MAX_ZOOM, pressureTempMaxZoom, type HdAgency } from '../../utils/radarPhysics';
import { JET_MAX_ZOOM } from '../../utils/windField';

// La càmera només es mou quan la capa no es veuria bé on mira l'usuari
// (abans, la foto NASA i els focs l'allunyaven fins a mig continent i el
// relleu 3D l'acostava fins a z11,5).
// Foto NASA: sencera fins a NASA_REAL_FULL_OPACITY_ZOOM (useMapLifecycle);
// només si l'usuari mira més a prop s'allunya fins aquí.
// Relleu 3D: per sota d'aquest zoom el relleu exagerat 1,5 vegades gairebé no
// es nota, encara que el mapa s'inclini.
export const TERRAIN_MIN_ZOOM = 8;
export const TERRAIN_PITCH = 60;

interface UseCameraFlightProps {
  mapRef: MutableRefObject<Map | null>;
  lat: number;
  lon: number;
  activeBaseLayer: BaseLayerType;
  overlays: Overlays;
  styleReadyRef: MutableRefObject<boolean>;
  /** El mapa de vent amb el corrent en jet. */
  jet?: boolean;
}

export function useCameraFlight({
  mapRef,
  lat,
  lon,
  activeBaseLayer,
  overlays,
  styleReadyRef,
  jet = false
}: UseCameraFlightProps) {
  const isMountedRef = useRef<boolean>(true);

  // CORRECCIÓ (Fase 3): abans era un simple booleà compartit entre les 5+
  // crides de safeCameraExecute; si dues transicions demanaven una acció de
  // càmera abans que l'estil estigués carregat, la segona es perdia en
  // silenci. Ara és una cua: totes les accions pendents s'executen en ordre
  // quan arriba el proper 'idle'.
  const pendingActionsRef = useRef<Array<() => void>>([]);
  // Mapa on hi ha el `once('load')` pendent. Abans era un booleà: si aquell
  // mapa es destruïa abans del 'load' (pèrdua de context WebGL, o el doble
  // muntatge de StrictMode en dev), quedava a `true` per sempre i cap acció
  // de càmera del mapa nou s'executava.
  const loadListenerMapRef = useRef<Map | null>(null);

  const prevHdRef = useRef({
    goes: overlays.hdGoes,
    meteosat: overlays.hdMeteosat,
    himawari: overlays.hdHimawari
  });
  const prevAirmassUpperRef = useRef(overlays.airmass && !overlays.airmassSurface);
  const prevPressureTempZoomRef = useRef(pressureTempMaxZoom(overlays));
  // Amb el jet ja triat en obrir el mapa, el mapa ja s'obre lluny (useMapLifecycle, openingZoomCapRef).
  const prevJetRef = useRef(jet);
  const prevNasaRealRef = useRef(overlays.nasaReal);
  const prevTerrain3DRef = useRef(overlays.terrain3D);
  const prevBlackMarbleRef = useRef(activeBaseLayer === 'black_marble');

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  const safeCameraExecute = useCallback((action: () => void) => {
    const map = mapRef.current;
    if (!map || !isMountedRef.current) return;

    if (styleReadyRef.current) {
      action();
      return;
    }

    pendingActionsRef.current.push(action);

    if (loadListenerMapRef.current !== map) {
      loadListenerMapRef.current = map;
      // CORRECCIÓ: `once('load', ...)` en lloc de `once('idle', ...)` —
      // vegeu styleReadyRef a useMapLifecycle.ts.
      map.once('load', () => {
        if (loadListenerMapRef.current === map) loadListenerMapRef.current = null;
        const actions = pendingActionsRef.current;
        pendingActionsRef.current = [];
        if (isMountedRef.current) {
          actions.forEach((pendingAction) => pendingAction());
        }
      });
    }
  }, [mapRef, styleReadyRef]);

  // 1. Canvi de coordenades base
  // CORRECCIÓ (Fase 3): abans aquest efecte NO passava per safeCameraExecute,
  // era l'únic dels 6 sense protecció d'idle-defer. Si l'usuari canviava de
  // localització abans que el mapa acabés de carregar l'estil, el flyTo es
  // perdia i el mapa quedava encallat a la posició inicial.
  useEffect(() => {
    safeCameraExecute(() => {
      const map = mapRef.current;
      if (map) map.flyTo({ center: [lon, lat], speed: 1.2 });
    });
  }, [lat, lon, mapRef, safeCameraExecute]);

  // 2. Satèl·lits HD
  useEffect(() => {
    const goesTurnedOn = overlays.hdGoes && !prevHdRef.current.goes;
    const metTurnedOn = overlays.hdMeteosat && !prevHdRef.current.meteosat;
    const himaTurnedOn = overlays.hdHimawari && !prevHdRef.current.himawari;

    prevHdRef.current = {
      goes: overlays.hdGoes,
      meteosat: overlays.hdMeteosat,
      himawari: overlays.hdHimawari
    };

    // Si l'usuari ja mira dins la zona del satèl·lit (p. ex. Girona amb
    // Meteosat), no se l'envia al centre de la regió a z3: es manté el lloc i
    // només s'allunya fins a z5 (COARSE_CLOUDS_MAX_ZOOM) si estava més a prop,
    // com fan les capes NASA. Fora de la zona, vol transoceànic al centre de la
    // regió com sempre.
    const executeCamera = (agency: HdAgency, center: [number, number]) => {
      const map = mapRef.current;
      if (!map) return;
      const [west, south, east, north] = HD_BOUNDS[agency];
      const { lng, lat: centerLat } = map.getCenter();
      if (lng >= west && lng <= east && centerLat >= south && centerLat <= north) {
        if (map.getZoom() > COARSE_CLOUDS_MAX_ZOOM) map.flyTo({ zoom: COARSE_CLOUDS_MAX_ZOOM, pitch: 0, speed: 1.4, essential: true });
        return;
      }
      map.flyTo({
        center,
        zoom: 3.0,
        pitch: 0,
        speed: 1.4,
        essential: true
      });
    };

    if (goesTurnedOn) safeCameraExecute(() => executeCamera('goes', [-95, 38]));
    else if (metTurnedOn) safeCameraExecute(() => executeCamera('meteosat', [15, 45]));
    else if (himaTurnedOn) safeCameraExecute(() => executeCamera('himawari', [135, 20]));

  }, [overlays.hdGoes, overlays.hdMeteosat, overlays.hdHimawari, mapRef, safeCameraExecute]);

  // 2b. Masses d'aire d'alçada: com els satèl·lits HD, imatge de ~3 km que de
  // més a prop de z5 es veu a blocs. Es manté el lloc (cobreix tot el món).
  // Comptat també en passar d'«En superfície» a «En alçada».
  const airmassUpper = overlays.airmass && !overlays.airmassSurface;
  useEffect(() => {
    const turnedOn = airmassUpper && !prevAirmassUpperRef.current;
    prevAirmassUpperRef.current = airmassUpper;
    if (!turnedOn) return;
    safeCameraExecute(() => {
      const map = mapRef.current;
      if (map && map.getZoom() > COARSE_CLOUDS_MAX_ZOOM) {
        map.flyTo({ zoom: COARSE_CLOUDS_MAX_ZOOM, pitch: 0, speed: 1.4, essential: true });
      }
    });
  }, [airmassUpper, mapRef, safeCameraExecute]);

  // 2c. Temperatura en alçada: un embossament d'aire fred (500 hPa) o un front (850 hPa) fa centenars de quilòmetres, i
  // de més a prop de z4 o z5 es veuria una taca d'un sol color. Es manté el lloc. Comptat en encendre-la, en passar
  // d'«En superfície» a un nivell en alçada i de 850 a 500 hPa (que demana més lluny).
  const pressureTempZoom = pressureTempMaxZoom(overlays);
  useEffect(() => {
    const changed = pressureTempZoom !== null && pressureTempZoom !== prevPressureTempZoomRef.current;
    prevPressureTempZoomRef.current = pressureTempZoom;
    if (!changed) return;
    safeCameraExecute(() => {
      const map = mapRef.current;
      if (map && map.getZoom() > pressureTempZoom) {
        map.flyTo({ zoom: pressureTempZoom, pitch: 0, speed: 1.4, essential: true });
      }
    });
  }, [pressureTempZoom, mapRef, safeCameraExecute]);

  // 2d. Corrent en jet (mapa de vent): fa milers de quilòmetres, i de més a prop de JET_MAX_ZOOM es veuria una franja
  // d'un sol color. En triar-lo, o en passar al mapa de vent amb el jet triat. Es manté el lloc.
  // D'un salt i no volant: de z7 a z3 el mapa passa de pla a globus, i a mig vol s'hi ajuntaven els programes gràfics del
  // globus, els fotogrames del mig i una lectura del jet per a la vista de sortida, que es llençava en arribar. Amb la
  // CPU alentida, l'aturada més llarga del canvi passa de 590 a 250 ms al mòbil (23/12/2026).
  useEffect(() => {
    const turnedOn = jet && !prevJetRef.current;
    prevJetRef.current = jet;
    if (!turnedOn) return;
    safeCameraExecute(() => {
      const map = mapRef.current;
      if (map && map.getZoom() > JET_MAX_ZOOM) map.jumpTo({ zoom: JET_MAX_ZOOM, pitch: 0 });
    });
  }, [jet, mapRef, safeCameraExecute]);

  // 3. NASA Real
  useEffect(() => {
    const isNasaNow = overlays.nasaReal;
    const wasNasaBefore = prevNasaRealRef.current;
    prevNasaRealRef.current = isNasaNow;

    if (isNasaNow && !wasNasaBefore) {
      safeCameraExecute(() => {
        const map = mapRef.current;
        if (!map) return;
        if (map.getZoom() > NASA_REAL_FULL_OPACITY_ZOOM) {
          map.flyTo({ zoom: NASA_REAL_FULL_OPACITY_ZOOM, speed: 1.3, curve: 1.42, essential: true });
        }
      });
    }
  }, [overlays.nasaReal, mapRef, safeCameraExecute]);

  // 4. Focs (NASA): la capa WMS es veu a qualsevol zoom; la càmera no es mou.

  // 5. Terrain 3D
  useEffect(() => {
    const isTerrainNow = overlays.terrain3D;
    const wasTerrainBefore = prevTerrain3DRef.current;
    prevTerrain3DRef.current = isTerrainNow;

    if (isTerrainNow && !wasTerrainBefore) {
      safeCameraExecute(() => {
        const map = mapRef.current;
        if (!map) return;
        map.flyTo({ zoom: Math.max(map.getZoom(), TERRAIN_MIN_ZOOM), pitch: TERRAIN_PITCH, speed: 1.2, curve: 1.42, essential: true });
      });
    } else if (!isTerrainNow && wasTerrainBefore) {
      safeCameraExecute(() => {
        const map = mapRef.current;
        if (map) map.flyTo({ pitch: 0, speed: 1.2, essential: true });
      });
    }
  }, [overlays.terrain3D, mapRef, safeCameraExecute]);

  // 6. Terra de Nit (Black Marble)
  useEffect(() => {
    const isBlackMarbleNow = activeBaseLayer === 'black_marble';
    const wasBlackMarbleBefore = prevBlackMarbleRef.current;
    prevBlackMarbleRef.current = isBlackMarbleNow;

    if (isBlackMarbleNow && !wasBlackMarbleBefore) {
      safeCameraExecute(() => {
        const map = mapRef.current;
        if (!map) return;
        const currentZoom = map.getZoom();
        if (currentZoom > 3.0) map.flyTo({ zoom: 2.2, pitch: 0, bearing: 0, speed: 1.2, curve: 1.42, essential: true });
      });
    }
  }, [activeBaseLayer, mapRef, safeCameraExecute]);
}