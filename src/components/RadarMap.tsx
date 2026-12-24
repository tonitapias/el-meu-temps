// RadarMap.tsx
import { useEffect, useState, useRef, useCallback, useMemo, Dispatch, SetStateAction } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useTranslation } from '../i18n';
import { Info } from 'lucide-react';

// 1. DOMINI FÍSIC EXTRET
import {
  BaseLayerType,
  BaseLayerConfig,
  Overlays,
  CloudSource,
  OverlayToggleKey,
  getBlackMarbleUrl,
  getCloudSource,
  hdAgencyForPoint,
  hdCoversPoint,
  tempLevelOf,
  airmassRestSlot,
  airmassSourceForPoint,
  seesAirmassRest,
  computeAirmassSlot,
  withCloudSatellite,
  withHdAgency,
  type HdView,
  isMeteosatOnlyView,
  type AirmassSource,
  type HdAgency,
} from '../utils/radarPhysics';
import { loadRadarLayers, saveRadarLayers } from '../utils/radarLayerPrefs';
import type { WeatherUnit } from '../utils/formatters';
import { readStorage } from '../utils/safeStorage';

// 2. DOMINI D'ESTAT EXTRET
import { useRadarSources } from '../hooks/useRadarData';

// 3. COMPONENTS DE UI EXTRETS
import { RadarOverlays } from './radar/RadarOverlays';
import { RadarPlaybackControls } from './radar/RadarPlaybackControls';
import { RadarLayerMenu, type Backdrop } from './radar/RadarLayerMenu';
import { RadarLegend } from './radar/RadarLegend';
import { WindTimeline } from './radar/WindTimeline';
import { WindModeToggle } from './radar/WindModeToggle';
import { TemperatureTimeline } from './radar/TemperatureTimeline';
import { RainForecastTimeline } from './radar/RainForecastTimeline';
import { RainForecastBadge } from './radar/RainForecastBadge';
import { SatelliteTimeline } from './radar/SatelliteTimeline';
import { MapSpanToggle, type MapSpan } from './radar/MapSpanToggle';
import { BackToNowButton } from './radar/MapTimeBar';
import { ProjectionBadge } from './radar/ProjectionBadge';
import type { WindColorMode } from '../utils/windField';

// 4. ELS NOUS HOOKS (CLEAN ARCHITECTURE)
import { useAstroEngine } from '../hooks/radar/useAstroEngine';
import { useCameraFlight } from '../hooks/radar/useCameraFlight';
import { useRadarAnimation } from '../hooks/radar/useRadarAnimation';
import { useMapLifecycle } from '../hooks/radar/useMapLifecycle';
import { useAirmassTimeline, useAmericasLightningTimeline, useGibsTimeline, useHdTimeline, useLightningTimeline } from '../hooks/radar/useHdTimeline';
import { useCloudSatellite, type CloudView } from '../hooks/radar/useCloudSatellite';
import { useSurfaceTemperature } from '../hooks/radar/useSurfaceTemperature';
import { useSatelliteImage } from '../hooks/radar/useSatelliteImage';
import { useStepPlayback } from '../hooks/radar/useStepPlayback';
import { useIsobars } from '../hooks/radar/useIsobars';
import { useColdCores } from '../hooks/radar/useColdCores';
import { useIsotherms } from '../hooks/radar/useIsotherms';
import { useWindField } from '../hooks/radar/useWindField';
import { useRainTimeline, useTemperatureTimeline, useWindTimeline } from '../hooks/radar/useForecastTimeline';
import { useMapPoint } from '../hooks/radar/useMapPoint';
import { useJetCrashGuard } from '../hooks/radar/useJetCrashGuard';
import { useRadarPlaceRain } from '../hooks/radar/useRadarPlaceRain';
import { useRainPlaceSeries, useTemperaturePlaceSeries, useWindPlaceSeries } from '../hooks/radar/usePlaceSeries';
import { useMapValue } from '../hooks/radar/useMapValue';
import { useNow } from '../hooks/useNow';
import { buildRadarTimeline, lastMeasuredSec, RADAR_FRESH_SEC } from '../utils/radarTimeline';
import type { RadarPalette } from '../utils/rainPalette';
import { isobarThemeFor } from '../utils/isobars';
import { TEMP_LEVEL_HPA, type TempLevel } from '../utils/surfaceTemperature';
import { JET_MAX_ZOOM, windViewOverlays } from '../utils/windField';
import { canShowRainForecast, rainForecastOverlays, rainForecastThemeFor } from '../utils/rainForecast';
import { nearestStepIndex, temperatureForecastOverlays } from '../utils/temperatureForecast';
import { hasSatelliteHistory, satelliteHistoryOverlays, satelliteHistorySteps, satelliteTrackOf, withoutSatellites } from '../utils/satelliteHistory';
import { rainPeriodText, type MapProbeKind, type MapProbeValue } from '../utils/mapProbe';
import { MapProbe } from './radar/MapProbe';
import { MapLoadingNotice } from './radar/MapLoadingNotice';
import { useDelayedFlag } from '../hooks/useDelayedFlag';
import { useSettledValue } from '../hooks/useSettledValue';
import { forecastDayLabel, pastDayLabel } from '../utils/forecastDayLabel';
import { deviceZone, placeTime } from '../utils/placeClock';
import type { ZoneCtx } from '../utils/solar/solarTime';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN || '';

// La imatge Meteosat de la capa HD i els llamps del Lightning Imager (també a
// bord de Meteosat-12) són CC BY 4.0 (EUMETSAT Data Policy, art. 6.3), que
// exigeix aquesta fórmula. "modified": l'app hi aplica saturació i contrast.
const EUMETSAT_ATTRIBUTION = `Contains modified EUMETSAT Meteosat data ${new Date().getFullYear()}`;

if (MAPBOX_TOKEN) {
  mapboxgl.accessToken = MAPBOX_TOKEN;
} else {
  console.error("Alerta: No s'ha detectat VITE_MAPBOX_TOKEN al fitxer .env");
}

export type RadarMapView = 'radar' | 'wind';

const NO_PREFETCH: ReadonlyArray<number> = [];
const NO_STEPS: ReadonlyArray<number> = [];
/** El mosaic mundial al voltant de la imatge de Meteosat (airmassRestSlot). */
const AIRMASS_REST = { agency: 'airmass', variant: 'airmassRest' } as const;
const DEVICE_ZONE = deviceZone();

// Què pinten els colors del mapa de vent (vent o ratxes): es recorda d'una vegada per l'altra.
const WIND_COLORS_KEY = 'meteoai_wind_colors';
const readWindColors = (): WindColorMode => {
  try {
    const saved = localStorage.getItem(WIND_COLORS_KEY);
    return saved === 'gusts' || saved === 'jet' ? saved : 'wind';
  } catch {
    return 'wind';
  }
};

interface RadarMapProps {
  lat: number;
  lon: number;
  /**
   * Pestanya del modal: el radar o el mapa de vent. Són el mateix mapa de Mapbox (una sola càrrega de mapa i un sol
   * context WebGL): amb el vent, s'atura l'animació del radar i el vent ocupa el lloc del temps (windViewOverlays).
   */
  view: RadarMapView;
  /** Quan s'ha obert el mapa de vent (segons): la barra de previsió comença a l'hora en punt més propera. */
  windOpenedAtSec: number;
  // Elevat a RadarModal.tsx: cal que el modal sàpiga si el menú està obert
  // per gestionar correctament Esc / botó enrere sense sortir del modal.
  // Tipat igual que el `useState` real de RadarModal (Dispatch<SetStateAction<boolean>>),
  // no una simple (show: boolean) => void, perquè useMapLifecycle ho exigeix.
  showLayerMenu: boolean;
  setShowLayerMenu: Dispatch<SetStateAction<boolean>>;
  /** Minuts de projecció que hi ha després de l'última imatge del radar (0, cap): per a la capçalera del modal. */
  onProjectionChange?: (minutes: number) => void;
  /** Quines hores es miren al radar («Ara · 24 h · 6 dies»): també per a la capçalera. */
  onSpanChange?: (span: MapSpan) => void;
  /** El fus del lloc consultat: totes les hores del mapa són les d'allà, també amb el mapa mogut. Sense, el del dispositiu. */
  zone?: ZoneCtx;
}

// Temps que es veu cada hora de la previsió en reproduir-la (comptat des que ja es veu, no des que es demana).
const WIND_STEP_MS = 900;
// Hores que es llegeixen per avançat amb la reproducció en marxa. Cada lectura triga 2-4 s (quatre o cinc anades i
// tornades seguides al dipòsit), però en van unes quantes alhora: amb 4, gairebé una hora nova cada segon. Aturar-la
// deixa com a molt 4 hores llegides de més (uns 900 KB a la vista inicial).
const WIND_PREFETCH = 4;
// La temperatura a 6 dies, igual: una hora de l'AROME HD són de 200 a 360 KB, i la resta, de 60 a 140.
const TEMP_PREFETCH = 4;
// En arrossegar la seva barra o la del satèl·lit, l'hora on s'atura el dit: les del camí no es demanen (el vent ho fa a
// useWindField).
const SEEK_SETTLE_MS = 120;
// Reproduint, les línies de sobre (isobares, isotermes, nuclis freds) surten d'un altre fitxer i poden arribar més tard que
// la temperatura: s'esperen, però com a molt aquesta estona, per si no arriben mai.
const TEMP_LINES_WAIT_MS = 3000;
// El satèl·lit de 24 h: quant es veu cada imatge en reproduir-lo i quantes se'n llegeixen per avançat. Una imatge són de quatre a
// dotze tessel·les i triga prop d'un segon: amb tres per avançat, n'hi ha una de nova cada mig segon.
const HISTORY_STEP_MS = 500;
const HISTORY_PREFETCH = 3;
// Les isobares, que canvien cada tres hores, es llegeixen per avançat amb les imatges i no triguen gaire.
const HISTORY_LINES_WAIT_MS = 1500;
// Quant ha de durar una càrrega del vent, de la temperatura o del satèl·lit de 24 h perquè surti l'avís «Carregant…».
const MAP_LOADING_DELAY_MS = 600;
// Cada quant es mira si l'última imatge del radar encara és d'ara i si ja en toca una de nova: en surt una cada 10 min i
// arriba 1 o 2 min després. La llista no es demana més d'un cop per minut (manifestFreshUntil).
const CLOCK_MS = 30_000;
const NEXT_RADAR_IMAGE_SEC = 11 * 60;

export default function RadarMap({ lat, lon, view, windOpenedAtSec, showLayerMenu, setShowLayerMenu, onProjectionChange, onSpanChange, zone = DEVICE_ZONE }: RadarMapProps) {
  // L'idioma de l'app (usePreferences().lang, vegeu src/i18n.ts).
  const { t, lang } = useTranslation();

  // Una sola font de radar: LibreWXR, o RainViewer si LibreWXR no respon, no envia imatges o hi és encallat (useRadarSources).
  const { loading, error, mapData: radarData, fetchRadarData } = useRadarSources(lat, lon);

  // Línia temporal del radar: les imatges mesurades i, si l'última és d'ara, la projecció.
  const nowSec = useNow(CLOCK_MS);
  const measuredSec = lastMeasuredSec(radarData);
  const radarIsFresh = measuredSec !== null && nowSec - measuredSec <= RADAR_FRESH_SEC;
  const timeline = useMemo(() => (radarData ? buildRadarTimeline(radarData, radarIsFresh) : null), [radarData, radarIsFresh]);
  // Amb el radar obert, les imatges noves entren soles (abans calia prémer el botó d'actualitzar).
  useEffect(() => {
    if (view === 'radar' && measuredSec !== null && nowSec - measuredSec >= NEXT_RADAR_IMAGE_SEC) void fetchRadarData(false, true);
  }, [view, nowSec, measuredSec, fetchRadarData]);

  const BASE_LAYERS: Record<BaseLayerType, BaseLayerConfig> = useMemo(() => ({
    dark: { name: t('baseDark', 'Fosc'), url: `https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, attribution: '&copy; Mapbox' },
    light: { name: t('baseLight', 'Clar'), url: `https://api.mapbox.com/styles/v1/mapbox/light-v11/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, attribution: '&copy; Mapbox' },
    relief: { name: t('baseRelief', 'Relleu'), url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri' },
    sat_optic: { name: t('baseSat', 'Satèl·lit'), url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri' },
    black_marble: { name: t('baseNightMap', 'Terra de Nit (NASA)'), url: getBlackMarbleUrl(), attribution: '&copy; NASA GIBS' }
  }), [t]);

  // Estats UI Locals
  // Les capes s'obren com l'usuari les va deixar (radarLayerPrefs).
  const [initialLayers] = useState(() => loadRadarLayers(lat, lon));
  const [activeBaseLayer, setActiveBaseLayer] = useState<BaseLayerType>(initialLayers.base);
  const [showAttribution, setShowAttribution] = useState(false);
  const [overlays, setOverlays] = useState<Overlays>(initialLayers.overlays);
  const isWind = view === 'wind';
  // «6 dies»: la barra passa de les imatges del radar a les hores de la previsió, la de la temperatura si és la imatge de fons
  // o, si no, la de la pluja si la capa és encesa. Hi ha quan s'ha triat (segons: la barra comença a l'hora més propera) o
  // null. En treure les dues capes, en triar un satèl·lit (pickBackdrop) o en passar al mapa de vent es torna al radar, que
  // sempre s'obre amb el que passa ara.
  const canTemperature = !isWind && overlays.airmass && overlays.airmassSurface;
  const canForecast = canTemperature || (!isWind && canShowRainForecast(overlays));
  const [forecastAtSec, setForecastAtSec] = useState<number | null>(null);
  if (forecastAtSec !== null && !canForecast) setForecastAtSec(null);
  const isForecast = canForecast && forecastAtSec !== null;
  const isRain = isForecast && !canTemperature;
  // On mira el mapa: el lloc consultat en obrir-se, i després l'efecte 2d. En depèn d'on surten els «Núvols»: en infraroig,
  // Meteosat mentre el mapa només veu la seva zona, i l'IR global a la resta (useCloudSatellite); en color i a les últimes 24 h,
  // el satèl·lit HD que veu millor el centre, si hi arriba (`covered`; a l'Índia i a l'Àrtic, cap).
  const [cloudView, setCloudView] = useState<CloudView & HdView>(() => {
    const nearest = hdAgencyForPoint(lat, lon);
    return { meteosatOnly: isMeteosatOnlyView([lon, lat, lon, lat]), nearest, covered: hdCoversPoint(nearest, lat, lon) };
  });
  // «Ara · 24 h»: amb els «Núvols» o les «Masses d'aire» de fons, la barra passa a les seves imatges de les últimes 24 hores.
  // S'obre sempre amb «Ara», i en treure la imatge hi torna. Un cop a les 24 h, moure el mapa on no hi ha satèl·lit no en treu.
  const [historyOn, setHistoryOn] = useState(false);
  const canHistory = !isWind && hasSatelliteHistory(overlays) && (overlays.airmass || cloudView.covered || historyOn);
  if (historyOn && !canHistory) setHistoryOn(false);
  const isHistory = canHistory && historyOn;
  const span: MapSpan = isRain ? 'rain' : isForecast ? 'forecast' : isHistory ? 'history' : 'radar';
  useEffect(() => { onSpanChange?.(span); }, [span, onSpanChange]);
  // Al mapa de vent, el fons és sempre el fosc: l'estil no surt al menú del vent i el Clar o el Relleu aclarien els
  // colors (ja no quadraven amb la llegenda) i tornaven fosques les isobares i els noms, que es perdien sobre el blau.
  // La preferència de l'usuari no canvia: en tornar al radar, hi és.
  const mapBase: BaseLayerType = isWind ? 'dark' : activeBaseLayer;
  // El que ha triat l'usuari, o les capes del mapa de vent. El menú i les preferències, sempre `overlays`; la càmera,
  // `cameraOverlays`: el satèl·lit dels «Núvols» el posa l'app segons on mira el mapa, i no l'ha de moure.
  const cameraOverlays = useMemo(
    () => (isWind ? windViewOverlays(overlays) : isRain ? rainForecastOverlays(overlays) : isForecast ? temperatureForecastOverlays(overlays)
      : isHistory ? satelliteHistoryOverlays(overlays) : overlays),
    [isWind, isRain, isForecast, isHistory, overlays]);
  const chosenOverlays = useMemo(() => withHdAgency(cameraOverlays, cloudView), [cameraOverlays, cloudView]);
  const wantsClouds = getCloudSource(chosenOverlays) === 'global';
  const { timelineRef: hdTimelineRef, version: hdTimelineVersion, state: hdTimeline } = useHdTimeline(
    chosenOverlays.hdMeteosat || (wantsClouds && (cloudView.meteosatOnly || cloudView.nearest === 'meteosat')));
  const { satellite: liveCloudSatellite, withoutGlobal: withoutGlobalClouds } = useCloudSatellite({
    data: radarData, lat, lon, chosen: chosenOverlays, view: cloudView, meteosat: hdTimeline
  });
  // Amb les 24 h, sempre un satèl·lit HD: l'IR global no té imatges de tan enrere.
  const cloudSatellite = isHistory && wantsClouds ? cloudView.nearest : liveCloudSatellite;
  // El que es dibuixa.
  const mapOverlays = useMemo(() => (cloudSatellite ? withCloudSatellite(chosenOverlays, cloudSatellite) : chosenOverlays), [chosenOverlays, cloudSatellite]);
  const viewRef = useRef<RadarMapView>(view);
  const spanRef = useRef(span);
  const hdViewRef = useRef<HdView>(cloudView);
  const cloudSatelliteRef = useRef<HdAgency | null>(cloudSatellite);
  const withoutGlobalCloudsRef = useRef(withoutGlobalClouds);
  const forMap = useCallback((choice: Overlays) => {
    const o = withHdAgency(choice, hdViewRef.current);
    if (viewRef.current === 'wind') return windViewOverlays(o);
    if (spanRef.current === 'forecast' || spanRef.current === 'rain') {
      if (o.airmass && o.airmassSurface) return temperatureForecastOverlays(o);
      if (canShowRainForecast(o)) return rainForecastOverlays(o);
    }
    if (spanRef.current === 'history' && hasSatelliteHistory(o)) return withCloudSatellite(satelliteHistoryOverlays(o), hdViewRef.current.nearest);
    return cloudSatelliteRef.current ? withCloudSatellite(o, cloudSatelliteRef.current) : o;
  }, []);

  useEffect(() => {
    saveRadarLayers(activeBaseLayer, overlays);
  }, [activeBaseLayer, overlays]);

  // Referències essencials per als Hooks
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const overlaysRef = useRef<Overlays>(mapOverlays);
  const chosenOverlaysRef = useRef<Overlays>(chosenOverlays);
  const currentFrameTimestampRef = useRef<number | null>(null);
  // Les capes de l'animació del radar. Amb les 24 h, sense el satèl·lit, que el porta useSatelliteImage: però fins que la seva
  // primera imatge no és a punt, es queda la de l'animació i el mapa no parpelleja.
  const animationOverlaysRef = useRef<Overlays>(mapOverlays);
  const historyShownRef = useRef(false);
  const setMapOverlaysNow = useCallback((next: Overlays) => {
    const drawn = forMap(next);
    overlaysRef.current = drawn;
    animationOverlaysRef.current = historyShownRef.current && spanRef.current === 'history' && hasSatelliteHistory(next) ? withoutSatellites(drawn) : drawn;
  }, [forMap]);
  /** De quina hora és l'ombra de la nit: la de la imatge de les 24 h que es veu, o ara (null). */
  const nightAtSecRef = useRef<number | null>(null);

  // L'hora del lloc consultat i sempre en 24 h: abans era la del mòbil i, en anglès, sortia «05:00 PM», que no cap a la barra.
  const formatTime = useCallback((ts?: number | null) => placeTime(ts, zone), [zone]);

  // Capes independents (pluja, llamps, nit...). Els núvols van per setCloudSource.
  const toggleOverlay = useCallback((key: OverlayToggleKey) => {
    setOverlays(prev => {
      const next = { ...prev, [key]: !prev[key] };
      setMapOverlaysNow(next);
      return next;
    });
  }, [setMapOverlaysNow]);

  // Núvols: l'IR global, els satèl·lits HD i l'Airmass són excloents (CloudSource).
  const setCloudSource = useCallback((source: CloudSource) => {
    setOverlays(prev => {
      const next = {
        ...prev,
        satIR: source === 'global',
        hdMeteosat: source === 'meteosat',
        hdGoes: source === 'goes',
        hdHimawari: source === 'himawari',
        airmass: source === 'airmass'
      };
      setMapOverlaysNow(next);
      return next;
    });
  }, [setMapOverlaysNow]);

  // Font d'Airmass d'on mira el mapa (el centre): MSG a la seva zona, el mosaic a la resta. Comença per la del lloc
  // consultat i canvia en moure el mapa (efecte 2d). Abans era sempre la del lloc: des d'Europa, en anar a Amèrica o a
  // l'Àsia (p. ex. passant per GOES o Himawari), la imatge de MSG, que no hi arriba, deixava la capa buida.
  const [airmassSource, setAirmassSource] = useState<AirmassSource>(() => airmassSourceForPoint(lat, lon));
  // La que dibuixa l'animació del radar: canvia una mica més tard (efecte 2e).
  const airmassSourceRef = useRef(airmassSource);

  // Què es veu al mapa de vent (vent, ratxes o jet), desat al dispositiu.
  const [windColors, setWindColorsState] = useState<WindColorMode>(readWindColors);
  const setWindColors = useCallback((mode: WindColorMode) => {
    setWindColorsState(mode);
    try {
      localStorage.setItem(WIND_COLORS_KEY, mode);
    } catch {
      /* sense memòria del navegador: només per a aquesta vegada */
    }
  }, []);
  // Amb el jet, el mapa de vent s'obre lluny (JET_MAX_ZOOM): es llegeix en crear el mapa (useMapLifecycle).
  const jetOn = isWind && windColors === 'jet';
  const openingZoomCapRef = useRef<number | null>(jetOn ? JET_MAX_ZOOM : null);
  useEffect(() => { openingZoomCapRef.current = jetOn ? JET_MAX_ZOOM : null; }, [jetOn]);

  // --- ARRANQUEN ELS NOUS HOOKS (CLEAN ARCHITECTURE) ---

  const { mapRef, webglKey, styleReadyRef, syncLayersState, mapStopped, retryMap } = useMapLifecycle({
    mapContainerRef,
    lat,
    lon,
    activeBaseLayer: mapBase,
    BASE_LAYERS,
    overlaysRef,
    chosenOverlaysRef,
    openingZoomCapRef,
    setShowLayerMenu,
    syncAtmosphere: () => syncAtmosphere(),
    syncLighting: (ts: number | null) => syncLighting(ts),
    fetchRadarData,
    lang
  });

  const { syncAtmosphere, syncLighting, syncNight } = useAstroEngine({
    mapRef,
    lat,
    lon,
    activeBaseLayer: mapBase,
    currentFrameTimestampRef,
    styleReadyRef,
    nightAtSecRef
  });

  useJetCrashGuard(jetOn);

  // Hores pròpies de cada satèl·lit HD i dels llamps: només es demanen amb la
  // capa activa (les de Meteosat, més amunt).
  const { timelineRef: goesTimelineRef, version: goesTimelineVersion, state: goesTimeline } = useGibsTimeline('goes', mapOverlays.hdGoes);
  const { timelineRef: himawariTimelineRef, version: himawariTimelineVersion, state: himawariTimeline } = useGibsTimeline('himawari', mapOverlays.hdHimawari);
  const gibsTimelineRefs = useMemo(() => ({ goes: goesTimelineRef, himawari: himawariTimelineRef }), [goesTimelineRef, himawariTimelineRef]);
  const { timelineRef: lightningTimelineRef, version: lightningTimelineVersion } = useLightningTimeline(mapOverlays.lightning);
  const { timelineRef: americasLightningTimelineRef, version: americasLightningTimelineVersion } = useAmericasLightningTimeline(mapOverlays.lightning);
  const { timelineRef: airmassTimelineRef, version: airmassTimelineVersion, state: airmassTimeline } = useAirmassTimeline(mapOverlays.airmass);

  const {
    isPlaying, pausePlayback, currentFrameTimestamp, frameIndex, frameTimes, nowIndex, seekFrame,
    injectLayersIntoMap, togglePlay, setAnimationActive, applyFrameVisibility,
    refreshHdTimeline, refreshLightningTimeline, resetLayerBookkeeping, radarFramesRef, currentFrameIndexRef
  } = useRadarAnimation({
    withoutGlobalCloudsRef,
    mapRef,
    overlaysRef: animationOverlaysRef,
    currentFrameTimestampRef,
    syncLighting,
    syncAtmosphere,
    styleReadyRef,
    hdTimelineRef,
    gibsTimelineRefs,
    lightningTimelineRef,
    americasLightningTimelineRef,
    airmassTimelineRef,
    airmassSourceRef
  });

  useCameraFlight({
    mapRef,
    lat,
    lon,
    activeBaseLayer,
    overlays: cameraOverlays,
    styleReadyRef,
    jet: jetOn
  });

  // Hora de la imatge d'Airmass del fotograma que es veu, per a la llegenda: el
  // mosaic global surt cada 3 h i pot tenir unes quantes hores.
  const [airmassTime, setAirmassTime] = useState<string | null>(null);
  useEffect(() => {
    const state = airmassTimelineRef.current;
    const known = mapOverlays.airmass && currentFrameTimestamp !== null && (state.status === 'ready' || state.status === 'failed');
    const target = known ? computeAirmassSlot(currentFrameTimestamp, state.timeline, state.nowSec, airmassSource) : null;
    setAirmassTime(target ? formatTime(target.slot) : null);
  }, [mapOverlays.airmass, currentFrameTimestamp, airmassTimelineVersion, airmassSource, airmassTimelineRef, formatTime]);

  // Temperatura del model, a l'hora del fotograma que es veu: a 2 m o, en alçada, a 850 o a 500 hPa.
  const showSurfaceTemp = mapOverlays.airmass && mapOverlays.airmassSurface;
  const tempLevel: TempLevel = tempLevelOf(mapOverlays);
  // Amb la temperatura en superfície, el radar de LibreWXR es pinta amb la rampa de sobre la temperatura
  // (useRadarAnimation); RainViewer no la pot servir i hi continua amb la seva paleta.
  const radarPalette: RadarPalette = radarData && /rainviewer\.com/i.test(radarData.host) ? 'rainviewer'
    : showSurfaceTemp ? 'overTemperature' : 'nexrad';
  // Pluja prevista a 6 dies: la mateixa capa i la mateixa barra que la temperatura (tot el que en aquest fitxer comença per
  // temp), amb un altre camp dels models i els seus colors.
  const forecastField = isRain ? 'rain' : tempLevel;
  const rainTheme = rainForecastThemeFor(mapBase);
  // Barra de previsió de la temperatura o de la pluja. L'hora triada es desa en segons i no com a posició: en alçada la barra
  // va de tres en tres hores, i en canviar de nivell es queda a l'hora que es mirava.
  const temperatureSteps = useTemperatureTimeline(isForecast && !isRain, forecastAtSec ?? 0, tempLevel);
  const rainSteps = useRainTimeline(isRain, forecastAtSec ?? 0);
  const tempSteps = isRain ? rainSteps : temperatureSteps;
  const [tempSelSec, setTempSelSec] = useState<number | null>(null);
  const [tempPlaying, setTempPlaying] = useState(false);
  const tempIndex = isForecast && tempSelSec !== null ? nearestStepIndex(tempSteps, tempSelSec) : 0;
  const tempAtSec = isForecast ? tempSteps[tempIndex] : null;
  const tempSettledSec = useSettledValue(tempAtSec, SEEK_SETTLE_MS);

  // Barra de les últimes 24 h del satèl·lit. L'hora triada es desa en segons: en canviar de satèl·lit o entre infraroig i color
  // l'última imatge és una altra, i es queda a l'hora que es mirava. null, l'última: si en surt una de nova, s'hi posa sola.
  const satelliteTrack = useMemo(
    () => (isHistory ? satelliteTrackOf(mapOverlays, { meteosat: hdTimeline, goes: goesTimeline, himawari: himawariTimeline, airmass: airmassTimeline }, airmassSource) : null),
    [isHistory, mapOverlays, hdTimeline, goesTimeline, himawariTimeline, airmassTimeline, airmassSource]);
  const satelliteSteps = useMemo(() => (satelliteTrack ? satelliteHistorySteps(satelliteTrack) : NO_STEPS), [satelliteTrack]);
  const [satelliteSelSec, setSatelliteSelSec] = useState<number | null>(null);
  const [satellitePlaying, setSatellitePlaying] = useState(false);
  const satelliteLast = satelliteSteps.length - 1;
  const satelliteIndex = satelliteSelSec !== null ? nearestStepIndex(satelliteSteps, satelliteSelSec) : Math.max(0, satelliteLast);
  const satelliteAtSec = satelliteSteps[satelliteIndex] ?? null;
  const satelliteSettledSec = useSettledValue(satelliteAtSec, SEEK_SETTLE_MS);
  const satellitePrefetchSecs = useMemo(
    () => (satellitePlaying ? satelliteSteps.slice(satelliteIndex + 1, satelliteIndex + 1 + HISTORY_PREFETCH) : NO_PREFETCH),
    [satellitePlaying, satelliteSteps, satelliteIndex]);
  // Reproduint, la de la barra; arrossegant-la, la d'on s'atura el dit (si encara és una de les hores d'aquest satèl·lit).
  const satelliteWantedSec = !satellitePlaying && satelliteSettledSec !== null && satelliteSteps.includes(satelliteSettledSec) ? satelliteSettledSec : satelliteAtSec;
  const satelliteHistory = useSatelliteImage({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: isHistory,
    track: satelliteTrack,
    atSec: satelliteWantedSec,
    prefetchSecs: satellitePrefetchSecs
  });
  const satelliteIsShown = satelliteHistory.state === 'ready' && satelliteHistory.shownSec === satelliteAtSec;

  // Masses d'aire mirant Europa o Àfrica: al voltant de la imatge de Meteosat, el mosaic mundial de la mateixa hora (cada 3 h).
  // Amb el mapa a prop no demana cap tessel·la. Les hores que vénen (les de l'animació o les de la reproducció de les 24 h) es
  // llegeixen per avançat: gairebé sempre és la mateixa imatge o una més.
  const showAirmass = mapOverlays.airmass && !mapOverlays.airmassSurface;
  const airmassAtSec = isHistory ? satelliteWantedSec : currentFrameTimestamp;
  // En sortir de la zona de Meteosat, el mosaic del voltant es queda fins que el mosaic sencer ja és al mapa (efecte 2e): si no,
  // en girar el globus tot quedava negre un moment.
  const [airmassLeaving, setAirmassLeaving] = useState<AirmassSource>(airmassSource);
  const airmassRestSource = airmassSource === 'msg' ? 'msg' : airmassLeaving;
  const airmassNextSecs = isHistory ? satellitePrefetchSecs : isPlaying ? frameTimes : NO_PREFETCH;
  const [airmassRestSec, airmassRestNextSecs] = useMemo((): [number | null, readonly number[]] => {
    const { status, timeline: published, nowSec } = airmassTimeline;
    if (!showAirmass || airmassAtSec === null || (status !== 'ready' && status !== 'failed')) return [null, NO_PREFETCH];
    const slotAt = (sec: number) => airmassRestSlot(sec, published, nowSec, airmassRestSource);
    const slot = slotAt(airmassAtSec);
    const next = new Set(airmassNextSecs.map(slotAt).filter((s): s is number => s !== null && s !== slot));
    return [slot, [...next]];
  }, [showAirmass, airmassAtSec, airmassNextSecs, airmassTimeline, airmassRestSource]);
  const airmassRest = useSatelliteImage({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: airmassRestSec !== null,
    track: AIRMASS_REST,
    atSec: airmassRestSec,
    prefetchSecs: airmassRestNextSecs
  });
  // L'hora del mosaic va a la llegenda només si se'n veu alguna part (efecte 2d).
  const [restInView, setRestInView] = useState(false);

  // L'hora de les capes del model: la de la previsió, la de la imatge del satèl·lit de les 24 h o la de la del radar que es veu.
  const modelAtSec = isForecast ? (tempPlaying ? tempAtSec : tempSettledSec ?? tempAtSec)
    : isHistory ? satelliteWantedSec : currentFrameTimestamp;
  const tempPrefetchSecs = useMemo(
    () => (isForecast && tempPlaying ? tempSteps.slice(tempIndex + 1, tempIndex + 1 + TEMP_PREFETCH) : NO_PREFETCH),
    [isForecast, tempPlaying, tempSteps, tempIndex]);
  const changeSpan = useCallback((next: MapSpan) => {
    setTempSelSec(null);
    setTempPlaying(false);
    setForecastAtSec(next === 'forecast' || next === 'rain' ? Date.now() / 1000 : null);
    setSatelliteSelSec(null);
    setSatellitePlaying(false);
    setHistoryOn(next === 'history');
  }, []);
  // A 6 dies, triar un satèl·lit és voler-lo veure: es torna al radar. Amb la temperatura o sense fons, es continua a la previsió.
  const pickBackdrop = useCallback((next: Backdrop) => {
    if (isForecast && (next === 'clouds' || next === 'airmass')) changeSpan('radar');
  }, [isForecast, changeSpan]);
  const surfaceTemp = useSurfaceTemperature({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: showSurfaceTemp || isRain,
    lat,
    lon,
    frameTimestamp: modelAtSec,
    level: forecastField,
    rainTheme,
    prefetchSecs: tempPrefetchSecs,
    dropAbandoned: isForecast
  });
  // El punt que llegeix la barra: el del mig del mapa, que és el lloc consultat fins que es mou.
  const point = useMapPoint(mapRef, webglKey, lat, lon);
  // La pluja en aquest punt a cada imatge, per a la barra; al mapa de vent, a la previsió i a les 24 h no cal.
  const placeRain = useRadarPlaceRain(isWind || span !== 'radar' ? null : timeline, point.lat, point.lon);
  const projectionMinutes = nowIndex >= 0 && nowIndex < frameTimes.length - 1
    ? Math.round((frameTimes[frameTimes.length - 1] - frameTimes[nowIndex]) / 60) : 0;
  useEffect(() => { onProjectionChange?.(projectionMinutes); }, [projectionMinutes, onProjectionChange]);
  const shownProjection = !isWind && span === 'radar' && nowIndex >= 0 && frameIndex > nowIndex && frameIndex < frameTimes.length
    ? Math.round((frameTimes[frameIndex] - frameTimes[nowIndex]) / 60) : null;

  // Barra de previsió del mapa de vent: l'hora triada i la reproducció van lligades a quan s'ha obert (en tornar-hi,
  // es comença de nou per ara, aturat).
  const windSteps = useWindTimeline(isWind, windOpenedAtSec);
  const [windSel, setWindSel] = useState<{ anchor: number; index: number } | null>(null);
  const [windPlayAnchor, setWindPlayAnchor] = useState<number | null>(null);
  const windIndex = windSel?.anchor === windOpenedAtSec ? Math.min(windSel.index, windSteps.length - 1) : 0;
  const windAtSec = windSteps[windIndex];
  const windPlaying = isWind && windPlayAnchor === windOpenedAtSec;

  // Isobares de l'ECMWF a l'hora del fotograma: blanques, i fosques sobre el mapa clar i el relleu. Les lletres de
  // les altes i les baixes, les de l'idioma (A/B, H/L, A/D).
  const highLetter = t('isobarHighLetter', 'A');
  const lowLetter = t('isobarLowLetter', 'B');
  const isobarLetters = useMemo(() => ({ high: highLetter, low: lowLetter }), [highLetter, lowLetter]);
  const isobars = useIsobars({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: mapOverlays.isobars,
    level: mapOverlays.isobarsUpper ? 'upper' : 'surface',
    // Al mapa de vent, les isobares de l'hora del vent; amb la temperatura a 6 dies o el satèl·lit de 24 h, les de la seva.
    frameTimestamp: isWind ? windAtSec : modelAtSec,
    theme: isobarThemeFor(mapBase, mapOverlays),
    letters: isobarLetters,
    prefetchSecs: isHistory ? satellitePrefetchSecs : tempPrefetchSecs
  });
  // Amb la temperatura a 500 hPa, la del centre de cada embossament d'aire fred, amb la unitat de l'app (com el valor
  // d'un punt, MapProbe: el radar no la pot canviar).
  const [tempUnit] = useState<WeatherUnit>(() => (readStorage('meteoai_unit') === 'F' ? 'F' : 'C'));
  const coldCoresBusy = useColdCores({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: showSurfaceTemp && tempLevel === 'upper',
    frameTimestamp: modelAtSec,
    unit: tempUnit
  });
  // Amb la temperatura a 850 hPa, les isotermes de 0 i -5 °C (la neu) i de 20 °C (la calor).
  const isothermsBusy = useIsotherms({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: showSurfaceTemp && tempLevel === 'mid',
    frameTimestamp: modelAtSec,
    unit: tempUnit
  });
  // Mapa de vent: vent a 10 m del model, colors i partícules, a l'hora de la barra de previsió.
  const wind = useWindField({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: isWind,
    lat,
    lon,
    atSec: windAtSec,
    mode: windColors,
    prefetchSecs: windPlaying ? windSteps.slice(windIndex + 1, windIndex + 1 + WIND_PREFETCH) : NO_PREFETCH
  });
  // El vent en aquest punt, per a la barra: la sèrie de totes les hores i, de la que es veu, el mateix valor que el mapa. La sèrie
  // és de la cel·la més propera i el mapa interpola entre cel·les: en una costa amb muntanya, uns quants km/h de diferència.
  const placeWind = useWindPlaceSeries(wind.chain, point.lat, point.lon, windColors, windSteps);
  const mapWind = useMapValue(wind.readyAtSec === null ? null : `${wind.readyAtSec}|${windColors}|${wind.label}`, wind.sampleAt, point.lat, point.lon);
  // El mateix, amb la temperatura a 6 dies.
  const placeTemps = useTemperaturePlaceSeries(isForecast && !isRain ? surfaceTemp.chain : null, point.lat, point.lon, tempLevel, tempSteps);
  const placeRainForecast = useRainPlaceSeries(isRain ? surfaceTemp.chain : null, point.lat, point.lon, tempSteps);
  const tempIsShown = isForecast && surfaceTemp.readyAtSec !== null && surfaceTemp.readyAtSec === tempAtSec;
  const mapTemp = useMapValue(tempIsShown ? `${tempAtSec}|${forecastField}|${surfaceTemp.label}` : null, surfaceTemp.sampleAt, point.lat, point.lon);
  const tempPlayingNow = isForecast && tempPlaying && surfaceTemp.state !== 'error';
  const windPlayingNow = windPlaying && wind.state !== 'error';
  // Avís de càrrega del vent i de la temperatura (a dalt del mapa i a la llegenda): llegir una zona o una hora nova
  // triga uns segons. Només si dura: les hores llegides per avançat en reproduir no el fan parpellejar. Amb el vent i la
  // temperatura a 6 dies, també en reproduir, que s'atura fins que l'hora següent es veu (l'avís diu per què no avança);
  // no mentre es reprodueix el radar: no espera la temperatura i l'avís s'encenia i s'apagava a cada volta.
  const windLoading = useDelayedFlag(isWind && wind.state === 'loading', MAP_LOADING_DELAY_MS);
  const satelliteLoading = useDelayedFlag(isHistory && satelliteHistory.state === 'loading', MAP_LOADING_DELAY_MS);
  const surfaceTempLoading = useDelayedFlag((showSurfaceTemp || isRain) && !isPlaying && surfaceTemp.state === 'loading', MAP_LOADING_DELAY_MS);
  const rainPeriod = isRain && surfaceTemp.validSec !== null && surfaceTemp.hours !== null
    ? rainPeriodText(surfaceTemp.validSec, surfaceTemp.hours, formatTime) : null;

  // --- El valor d'un punt: un toc al mapa amb la capa de temperatura o la pluja prevista, o al mapa de vent ---
  const probeKind: MapProbeKind | null = isWind ? 'wind' : isRain ? 'rain' : showSurfaceTemp ? 'temperature' : null;
  const [probe, setProbe] = useState<{ lng: number; lat: number } | null>(null);
  // Canviar de capa o de mapa treu el punt (el patró de React per ajustar l'estat quan canvia el que el determina).
  const [probeFor, setProbeFor] = useState<MapProbeKind | null>(probeKind);
  if (probeFor !== probeKind) {
    setProbeFor(probeKind);
    setProbe(null);
  }
  const showLayerMenuRef = useRef(showLayerMenu);
  useEffect(() => { showLayerMenuRef.current = showLayerMenu; }, [showLayerMenu]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !probeKind) return;
    // Amb el menú de capes obert, el toc només el tanca (useMapLifecycle), com sempre: no hi deixa cap punt. Amb un
    // dit, després del touchstart el navegador envia un mousedown (amb el menú ja tancat): per això un termini i no
    // el darrer mousedown.
    let ignoreUntil = 0;
    const onDown = () => {
      if (showLayerMenuRef.current) ignoreUntil = performance.now() + 1000;
    };
    const onClick = (e: mapboxgl.MapMouseEvent) => {
      if (performance.now() < ignoreUntil) {
        ignoreUntil = 0;
        return;
      }
      setProbe({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    };
    map.on('mousedown', onDown);
    map.on('touchstart', onDown);
    map.on('click', onClick);
    return () => {
      map.off('mousedown', onDown);
      map.off('touchstart', onDown);
      map.off('click', onClick);
    };
  }, [probeKind, mapRef, webglKey]);
  // Es torna a llegir quan canvia el que es veu (l'hora, el model, vent o ratxes): amb la reproducció, el número
  // segueix els colors. Llegir-lo és instantani (les dades ja hi són per pintar-los).
  const probeSampler = probeKind === 'wind' ? wind.sampleAt : surfaceTemp.sampleAt;
  const probeTick = probeKind === 'wind'
    ? `${wind.state}|${wind.label}|${wind.validSec}|${windColors}`
    : `${surfaceTemp.state}|${surfaceTemp.label}|${surfaceTemp.validSec}|${forecastField}`;
  const probePointKey = probe && probeKind ? `${probeKind}|${probe.lng}|${probe.lat}` : null;
  const [probeValue, setProbeValue] = useState<{ pointKey: string; value: MapProbeValue | null } | null>(null);
  useEffect(() => {
    if (!probe || !probePointKey) return;
    let cancelled = false;
    probeSampler(probe.lat, probe.lng).then((value) => {
      // undefined: ara no es pot llegir (la capa carrega); l'etiqueta es queda com estava.
      if (!cancelled && value !== undefined) setProbeValue({ pointKey: probePointKey, value });
    });
    return () => { cancelled = true; };
  }, [probe, probePointKey, probeSampler, probeTick]);
  // Mentre es llegeix un punt nou, res (undefined); en canviar d'hora, el valor d'abans fins que arriba el nou.
  const shownProbeValue = probeValue && probeValue.pointKey === probePointKey ? probeValue.value : undefined;

  // Reproducció: cada hora es queda WIND_STEP_MS un cop es veu, i a l'última s'atura (cada hora són uns 200 KB: no
  // torna a començar sola).
  useEffect(() => {
    if (!windPlayingNow || wind.readyAtSec !== windAtSec) return;
    const timer = setTimeout(() => {
      if (windIndex >= windSteps.length - 1) {
        setWindPlayAnchor(null);
        return;
      }
      setWindSel({ anchor: windOpenedAtSec, index: windIndex + 1 });
    }, WIND_STEP_MS);
    return () => clearTimeout(timer);
  }, [windPlayingNow, wind.readyAtSec, windAtSec, windIndex, windSteps.length, windOpenedAtSec]);

  const seekWind = useCallback((index: number) => {
    setWindPlayAnchor(null);
    setWindSel({ anchor: windOpenedAtSec, index });
  }, [windOpenedAtSec]);
  const toggleWindPlay = useCallback(() => {
    if (windPlaying) {
      setWindPlayAnchor(null);
      return;
    }
    // Des del final, torna a començar.
    if (windIndex >= windSteps.length - 1) setWindSel({ anchor: windOpenedAtSec, index: 0 });
    setWindPlayAnchor(windOpenedAtSec);
  }, [windPlaying, windIndex, windSteps.length, windOpenedAtSec]);

  // La reproducció de la temperatura o de la pluja a 6 dies, com la del vent. A més, cada hora espera les seves línies (isobares,
  // isotermes, nuclis freds).
  const isobarsBusy = mapOverlays.isobars && isobars.state === 'loading';
  const nextTemp = useCallback(() => {
    if (tempIndex >= tempSteps.length - 1) setTempPlaying(false);
    else setTempSelSec(tempSteps[tempIndex + 1]);
  }, [tempIndex, tempSteps]);
  useStepPlayback({
    playing: tempPlayingNow, isShown: tempIsShown, linesBusy: isobarsBusy || isothermsBusy || coldCoresBusy, atSec: tempAtSec,
    stepMs: WIND_STEP_MS, linesWaitMs: TEMP_LINES_WAIT_MS, onNext: nextTemp
  });
  // I la del satèl·lit: comença 24 h enrere i s'atura a l'última imatge.
  const nextSatellite = useCallback(() => {
    if (satelliteIndex >= satelliteLast) setSatellitePlaying(false);
    else setSatelliteSelSec(satelliteIndex + 1 >= satelliteLast ? null : satelliteSteps[satelliteIndex + 1]);
  }, [satelliteIndex, satelliteLast, satelliteSteps]);
  useStepPlayback({
    playing: isHistory && satellitePlaying, isShown: satelliteIsShown, linesBusy: isobarsBusy, atSec: satelliteAtSec,
    stepMs: HISTORY_STEP_MS, linesWaitMs: HISTORY_LINES_WAIT_MS, onNext: nextSatellite
  });
  const seekSatellite = useCallback((index: number) => {
    setSatellitePlaying(false);
    setSatelliteSelSec(index >= satelliteLast ? null : satelliteSteps[index]);
  }, [satelliteLast, satelliteSteps]);
  const toggleSatellitePlay = useCallback(() => {
    if (!satellitePlaying && satelliteIndex >= satelliteLast) setSatelliteSelSec(satelliteSteps[0] ?? null);
    setSatellitePlaying(!satellitePlaying);
  }, [satellitePlaying, satelliteIndex, satelliteLast, satelliteSteps]);

  const seekTemp = useCallback((index: number) => {
    setTempPlaying(false);
    setTempSelSec(tempSteps[index] ?? null);
  }, [tempSteps]);
  const toggleTempPlay = useCallback(() => {
    if (!tempPlaying && tempIndex >= tempSteps.length - 1) setTempSelSec(null);
    setTempPlaying(!tempPlaying);
  }, [tempPlaying, tempIndex, tempSteps.length]);

  // --- CONNECTORS FILLS (PONT ENTRE HOOKS) ---

  // 0. Mapa nou (pèrdua de context WebGL): les capes del mapa destruït ja no
  // existeixen. L'efecte 2 també depèn de webglKey i, quan el mapa nou acaba
  // de carregar, torna a crear les capes de la finestra actual.
  useEffect(() => {
    resetLayerBookkeeping();
  }, [webglKey, resetLayerBookkeeping]);

  // 1. Dades Noves (Injecció)
  useEffect(() => {
    if (radarData && timeline && mapRef.current) {
      injectLayersIntoMap(radarData, timeline);
    }
  }, [radarData, timeline, injectLayersIntoMap, mapRef]);

  // 2. Sincronització global quan canvien els overlays, la baseLayer, la
  // pestanya o el mapa (webglKey). syncLayersState és estable: no s'executa a
  // cada render. Primer, la pestanya i les capes que en depenen, per a l'animació.
  const historyShown = isHistory && satelliteHistory.shownSec !== null;
  useEffect(() => {
    viewRef.current = view;
    spanRef.current = span;
    hdViewRef.current = cloudView;
    cloudSatelliteRef.current = cloudSatellite;
    withoutGlobalCloudsRef.current = withoutGlobalClouds;
    overlaysRef.current = mapOverlays;
    historyShownRef.current = historyShown;
    animationOverlaysRef.current = historyShown ? withoutSatellites(mapOverlays) : mapOverlays;
    chosenOverlaysRef.current = chosenOverlays;
  }, [view, span, cloudView, cloudSatellite, withoutGlobalClouds, mapOverlays, historyShown, chosenOverlays]);

  useEffect(() => {
    syncLayersState(
      mapOverlays,
      mapBase,
      applyFrameVisibility,
      currentFrameIndexRef.current,
      radarFramesRef.current.length
    );
    // `withoutGlobalClouds`: amb els núvols en color, en sortir de la zona de Meteosat cal l'IR global i les capes no canvien.
    // `historyShown`: amb la primera imatge de les 24 h al mapa, l'animació deixa anar el seu satèl·lit.
  }, [mapBase, mapOverlays, withoutGlobalClouds, historyShown, webglKey, syncLayersState, applyFrameVisibility, currentFrameIndexRef, radarFramesRef]);

  // 2a. L'ombra de la nit, la de l'hora de la imatge de les 24 h que es veu.
  const nightAtSec = isHistory ? satelliteHistory.shownSec : null;
  useEffect(() => {
    nightAtSecRef.current = nightAtSec;
    if (mapOverlays.night) syncNight();
  }, [nightAtSec, mapOverlays.night, syncNight]);

  // 2b. Franges HD noves (/hd/meteosat/latest, /hd/goes/latest,
  // /hd/himawari/latest) i d'Airmass (/airmass/latest).
  useEffect(() => {
    if (hdTimelineVersion + goesTimelineVersion + himawariTimelineVersion + airmassTimelineVersion > 0) refreshHdTimeline();
  }, [hdTimelineVersion, goesTimelineVersion, himawariTimelineVersion, airmassTimelineVersion, refreshHdTimeline]);

  // 2c. Franges de llamps noves (/lightning/latest i /lightning/americas/latest).
  useEffect(() => {
    if (lightningTimelineVersion + americasLightningTimelineVersion > 0) refreshLightningTimeline();
  }, [lightningTimelineVersion, americasLightningTimelineVersion, refreshLightningTimeline]);

  // 2d. Font dels «Núvols» i de l'Airmass segons on mira el mapa, en acabar cada moviment (també el vol en canviar
  // d'ubicació o en triar GOES o Himawari) i en carregar un mapa nou (pèrdua de context WebGL).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const followCenter = () => {
      const { lng, lat: centerLat } = map.getCenter();
      const bounds = map.getBounds();
      const meteosatOnly = !!bounds && isMeteosatOnlyView([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
      const nearest = hdAgencyForPoint(centerLat, lng);
      const covered = hdCoversPoint(nearest, centerLat, lng);
      setRestInView(!!bounds && seesAirmassRest([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]));
      setCloudView((prev) => (prev.meteosatOnly === meteosatOnly && prev.nearest === nearest && prev.covered === covered
        ? prev : { meteosatOnly, nearest, covered }));
      const next = airmassSourceForPoint(centerLat, lng);
      setAirmassSource(next);
    };
    map.on('moveend', followCenter);
    map.on('load', followCenter);
    return () => {
      map.off('moveend', followCenter);
      map.off('load', followCenter);
    };
  }, [mapRef, webglKey]);

  // 2e. Canvi de font de l'Airmass amb la capa a la vista: fora les imatges de l'altra font i es creen les de la nova. En entrar a
  // la zona de Meteosat amb el globus a la vista, quan el mosaic que l'envolta ja hi és; en sortir-ne, aquest se'n va quan el mapa
  // ja té el mosaic sencer.
  const waitForRest = airmassSource === 'msg' && restInView && airmassRest.state === 'loading';
  useEffect(() => {
    if (waitForRest || airmassSourceRef.current === airmassSource) return;
    airmassSourceRef.current = airmassSource;
    if (overlaysRef.current.airmass) refreshHdTimeline();
  }, [airmassSource, waitForRest, refreshHdTimeline]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || airmassSource === 'msg') return;
    const onIdle = () => setAirmassLeaving(airmassSource);
    map.on('idle', onIdle);
    return () => {
      map.off('idle', onIdle);
      // En tornar a la zona de Meteosat. Aquí i no en acabar el moviment: el repòs de just després encara el sent `onIdle`.
      setAirmassLeaving('msg');
    };
  }, [airmassSource, mapRef, webglKey]);

  // 3. Play/Pause: l'animació del radar s'atura en passar al mapa de vent, a la temperatura a 6 dies o al satèl·lit de 24 h.
  const radarBarOff = isWind || span !== 'radar';
  useEffect(() => {
    if (radarBarOff) {
      const t = setTimeout(() => { pausePlayback(); }, 0);
      return () => clearTimeout(t);
    }
  }, [radarBarOff, pausePlayback]);

  useEffect(() => {
    setAnimationActive(isPlaying && !radarBarOff);
  }, [isPlaying, radarBarOff, setAnimationActive]);


  return (
    <div className="relative w-full h-full min-h-0 overflow-hidden bg-[#020308] select-none [transform:translateZ(0)]">

      <RadarOverlays
        loading={loading}
        error={error}
        onForceSync={() => fetchRadarData(true)}
        mapStopped={mapStopped}
        onRetryMap={retryMap}
      />

      <div key={`mapbox-phoenix-${webglKey}`} ref={mapContainerRef} className="w-full h-full" />

      {/* Per sobre de la barra de temps (MapTimeBar): 64 px al mòbil i 76 a partir de 640 px d'ample i 500 d'alt. */}
      <div className="absolute bottom-[calc(max(env(safe-area-inset-bottom,24px),24px)+72px)] [@media(min-width:640px)_and_(min-height:500px)]:bottom-[calc(max(env(safe-area-inset-bottom,24px),24px)+84px)] left-[max(env(safe-area-inset-left,10px),10px)] z-[999] flex flex-col items-start gap-1.5 pointer-events-none">
        {showAttribution && (
          <>
            <a
              href="https://librewxr.net/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('openBrowser')}
              className="flex flex-col gap-0.5 px-2.5 py-1.5 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              <span className="text-[10px] font-mono uppercase tracking-wider leading-none">{t('radarData')}</span>
              <span className="text-[10px] font-mono opacity-70 leading-none">{t('radarFail')}</span>
            </a>
            {/* Atribució obligatòria de Mapbox i OpenStreetMap (mapes Fosc/Clar, relleu 3D i etiquetes). */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 pointer-events-auto duration-200">
              <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300 transition-colors">© Mapbox</a>
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300 transition-colors">© OpenStreetMap</a>
            </div>
            {/* Atribució obligatòria de la imatge Meteosat (capa HD). */}
            <a
              href="https://www.eumetsat.int/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              {EUMETSAT_ATTRIBUTION}
            </a>
            {/* GOES i Himawari HD: imatges de NASA GIBS a partir de dades de
                NOAA (GOES) i de JMA (Himawari); el GeoColor de GOES (algorisme
                de CIRA), sobretot de NOAA/NESDIS. */}
            <a
              href="https://nasa-gibs.github.io/gibs-api-docs/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              NASA GIBS · NOAA/NESDIS · GOES (CIRA) · Himawari (JMA)
            </a>
            {/* Aire fred (Airmass): RGB d'EUMETSAT; el mosaic global hi suma
                les dades de GOES (NOAA) i Himawari (JMA). */}
            <a
              href="https://view.eumetsat.int/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              Airmass RGB: EUMETSAT · GOES (NOAA) · Himawari (JMA)
            </a>
            {/* Llamps d'Amèrica: densitat de NOAA nowCOAST (xarxes NLDN i GLD360). */}
            <a
              href="https://nowcoast.noaa.gov/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              NOAA nowCOAST · NLDN/GLD360
            </a>
            {/* Masses d'aire en superfície i isobares: camps dels models d'Open-Meteo (CC BY 4.0). */}
            <a
              href="https://open-meteo.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto duration-200"
            >
              {t('surfaceTempAttribution', 'Temperatura: Open-Meteo (CC BY 4.0)')}
            </a>
          </>
        )}
        {/* Llegenda plegable: pluja i neu (amb la capa de precipitació), llamps i Airmass. */}
        <RadarLegend
          showPrecip={mapOverlays.precip}
          showLightning={mapOverlays.lightning}
          palette={radarPalette}
          showAirmass={showAirmass}
          airmassRestTime={restInView && airmassRest.shownSec !== null ? formatTime(airmassRest.shownSec) : null}
          airmassTime={isHistory ? (satelliteHistory.shownSec !== null ? formatTime(satelliteHistory.shownSec) : null) : airmassTime}
          showSurfaceTemp={showSurfaceTemp}
          surfaceTempModel={surfaceTemp.label}
          surfaceTempTime={surfaceTemp.validSec !== null ? formatTime(surfaceTemp.validSec) : null}
          surfaceTempState={surfaceTemp.state}
          surfaceTempLoading={surfaceTempLoading}
          surfaceTempLevel={tempLevel}
          showRainForecast={isRain}
          rainForecastModel={surfaceTemp.label}
          rainForecastPeriod={rainPeriod}
          rainForecastTheme={rainTheme}
          showIsobars={mapOverlays.isobars}
          isobarStep={isobars.step}
          isobarUpper={isobars.level === 'upper'}
          isobarTime={isobars.validSec !== null ? formatTime(isobars.validSec) : null}
          isobarState={isobars.state}
          showWind={isWind}
          windModel={wind.label}
          windTime={wind.validSec !== null ? formatTime(wind.validSec) : null}
          windState={wind.state}
          windLoading={windLoading}
          windMode={windColors}
        />
        <button
          onClick={() => setShowAttribution(v => !v)}
          aria-label={t('radarData')}
          aria-expanded={showAttribution}
          className="w-6 h-6 rounded-full flex items-center justify-center bg-black/30 backdrop-blur-md border border-white/10 text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto"
        >
          <Info className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* El centre del mapa: el punt que llegeix la barra. Amb vora fosca, perquè es vegi també sobre la pluja i el vent. */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none z-10 flex items-center justify-center">
        <div className="absolute inset-0 bg-cyan-400/20 rounded-full animate-ping"></div>
        <div className="w-2 h-2 bg-cyan-400 rounded-full shadow-[0_0_0_2px_rgba(5,8,16,0.85),0_0_12px_rgba(6,182,212,1)]"></div>
        <div className="absolute w-6 h-6 border-2 border-white/85 rounded-full shadow-[0_0_0_1px_rgba(5,8,16,0.6),inset_0_0_0_1px_rgba(5,8,16,0.6)]"></div>
      </div>

      <MapLoadingNotice
        layer={windLoading ? windColors : satelliteLoading ? 'satellite' : surfaceTempLoading ? (isRain ? 'rain' : 'temperature') : null}
        detail={satelliteLoading
          ? (satelliteAtSec !== null ? `${pastDayLabel(satelliteAtSec, nowSec, lang, t('today'), t('yesterday'), zone)} · ${formatTime(satelliteAtSec)}` : null)
          : windLoading
          // El vent: l'hora que es llegeix (el model surt quan ja hi és); la temperatura: el model i l'hora que vindran.
          ? (windAtSec !== undefined ? `${forecastDayLabel(windAtSec, windOpenedAtSec, lang, t('today'), t('tomorrow'), zone)} · ${formatTime(windAtSec)}` : null)
          // A 6 dies, com el vent: el dia i l'hora.
          : tempAtSec !== null && tempAtSec !== undefined
            ? `${!isRain && TEMP_LEVEL_HPA[tempLevel] ? `${TEMP_LEVEL_HPA[tempLevel]} hPa · ` : ''}${forecastDayLabel(tempAtSec, forecastAtSec ?? tempAtSec, lang, t('today'), t('tomorrow'), zone)} · ${formatTime(tempAtSec)}`
            : surfaceTemp.label && surfaceTemp.validSec !== null
              ? `${TEMP_LEVEL_HPA[tempLevel] ? `${TEMP_LEVEL_HPA[tempLevel]} hPa · ` : ''}${surfaceTemp.label} · ${formatTime(surfaceTemp.validSec)}`
              : null}
      />

      {probeKind && probe && (
        <MapProbe
          mapRef={mapRef}
          webglKey={webglKey}
          point={probe}
          value={shownProbeValue}
          formatTime={formatTime}
          onRemove={() => setProbe(null)}
          rainTheme={rainTheme}
        />
      )}

      <RadarLayerMenu
        showLayerMenu={showLayerMenu}
        setShowLayerMenu={setShowLayerMenu}
        activeBaseLayer={activeBaseLayer}
        setActiveBaseLayer={setActiveBaseLayer}
        overlays={overlays}
        toggleOverlay={toggleOverlay}
        cloudSource={getCloudSource(overlays)}
        setCloudSource={setCloudSource}
        hdAgency={cloudView.nearest}
        hdCovered={cloudView.covered}
        airmassSource={airmassSource}
        cloudSatellite={cloudSatellite}
        baseLayers={BASE_LAYERS}
        view={view}
        span={span}
        onPickBackdrop={pickBackdrop}
      />

      {shownProjection !== null && <ProjectionBadge minutes={shownProjection} showsGrey={mapOverlays.precip} />}
      {isRain && <RainForecastBadge detail={surfaceTemp.label && rainPeriod ? `${surfaceTemp.label} · ${rainPeriod}` : null} />}

      {!radarBarOff && <RadarPlaybackControls
        isPlaying={isPlaying}
        togglePlay={togglePlay}
        frameTimes={frameTimes}
        frameIndex={frameIndex}
        nowIndex={nowIndex}
        onSeek={seekFrame}
        nowSec={nowSec}
        placeRain={placeRain}
        atPlace={point.atPlace}
        palette={radarPalette}
        zone={zone}
      />}

      {/* A l'altura de la llegenda, a la dreta: a sobre de la barra de temps. En un portàtil, el menú de capes obert arribava
          fins aquí i tapava mig selector d'hores: s'aparta a la seva esquerra (16 + 64 + 8 + 400 px, i 8 de marge). */}
      <div className={`absolute bottom-[calc(max(env(safe-area-inset-bottom,24px),24px)+72px)] [@media(min-width:640px)_and_(min-height:500px)]:bottom-[calc(max(env(safe-area-inset-bottom,24px),24px)+84px)] right-[max(env(safe-area-inset-right,10px),10px)] ${showLayerMenu && !isWind ? '[@media(min-width:1024px)_and_(max-height:960px)]:right-[496px]' : ''} z-[999] flex flex-col items-end gap-2 pointer-events-none`}>
        {isWind
          ? windIndex > 0 && <BackToNowButton onClick={() => seekWind(0)} />
          : isForecast ? tempIndex > 0 && <BackToNowButton onClick={() => seekTemp(0)} />
          : isHistory ? satelliteIndex < satelliteLast && <BackToNowButton onClick={() => seekSatellite(satelliteLast)} />
          : nowIndex >= 0 && frameIndex !== nowIndex && <BackToNowButton onClick={() => seekFrame(nowIndex)} />}
        {isWind && <WindModeToggle mode={windColors} onChange={setWindColors} />}
        {(canForecast || canHistory) && <MapSpanToggle span={span} forecast={canTemperature ? 'forecast' : canForecast ? 'rain' : null} history={canHistory} onChange={changeSpan} />}
      </div>

      {isWind && (
        <WindTimeline
          steps={windSteps}
          index={windIndex}
          onSeek={seekWind}
          playing={windPlayingNow}
          onTogglePlay={toggleWindPlay}
          loading={wind.state === 'loading'}
          nowSec={windOpenedAtSec}
          zone={zone}
          mode={windColors}
          placeWind={placeWind}
          atPlace={point.atPlace}
          shownWind={mapWind?.kind === 'wind' ? mapWind.kmh : null}
        />
      )}

      {isRain && (
        <RainForecastTimeline
          steps={tempSteps}
          index={tempIndex}
          onSeek={seekTemp}
          playing={tempPlayingNow}
          onTogglePlay={toggleTempPlay}
          loading={!tempIsShown && surfaceTemp.state !== 'error'}
          nowSec={forecastAtSec}
          zone={zone}
          theme={rainTheme}
          placeRain={placeRainForecast}
          atPlace={point.atPlace}
          shownRain={mapTemp?.kind === 'rain' ? mapTemp.mmPerHour : null}
        />
      )}

      {isForecast && !isRain && (
        <TemperatureTimeline
          steps={tempSteps}
          index={tempIndex}
          onSeek={seekTemp}
          playing={tempPlayingNow}
          onTogglePlay={toggleTempPlay}
          loading={!tempIsShown && surfaceTemp.state !== 'error'}
          nowSec={forecastAtSec}
          zone={zone}
          level={tempLevel}
          unit={tempUnit}
          placeTemps={placeTemps}
          atPlace={point.atPlace}
          shownTemp={mapTemp?.kind === 'temperature' ? mapTemp.celsius : null}
        />
      )}

      {isHistory && (
        <SatelliteTimeline
          steps={satelliteSteps}
          index={satelliteIndex}
          onSeek={seekSatellite}
          playing={satellitePlaying}
          onTogglePlay={toggleSatellitePlay}
          loading={!satelliteIsShown}
          nowSec={nowSec}
          zone={zone}
          lat={point.lat}
          lon={point.lon}
        />
      )}

    </div>
  );
}