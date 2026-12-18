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
  airmassSourceForPoint,
  computeAirmassSlot,
} from '../utils/radarPhysics';
import { loadRadarLayers, saveRadarLayers } from '../utils/radarLayerPrefs';
import { getSafeLocale } from '../utils/formatters';

// 2. DOMINI D'ESTAT EXTRET
import { useRadarSources } from '../hooks/useRadarData';

// 3. COMPONENTS DE UI EXTRETS
import { RadarOverlays } from './radar/RadarOverlays';
import { RadarPlaybackControls } from './radar/RadarPlaybackControls';
import { RadarLayerMenu } from './radar/RadarLayerMenu';
import { RadarLegend } from './radar/RadarLegend';

// 4. ELS NOUS HOOKS (CLEAN ARCHITECTURE)
import { useAstroEngine } from '../hooks/radar/useAstroEngine';
import { useCameraFlight } from '../hooks/radar/useCameraFlight';
import { useRadarAnimation } from '../hooks/radar/useRadarAnimation';
import { useMapLifecycle } from '../hooks/radar/useMapLifecycle';
import { useAirmassTimeline, useAmericasLightningTimeline, useGibsTimeline, useHdTimeline, useLightningTimeline } from '../hooks/radar/useHdTimeline';
import { useSurfaceTemperature } from '../hooks/radar/useSurfaceTemperature';
import { useIsobars } from '../hooks/radar/useIsobars';
import { isobarThemeFor } from '../utils/isobars';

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

interface RadarMapProps {
  lat: number;
  lon: number;
  isActive: boolean;
  // Elevat a RadarModal.tsx: cal que el modal sàpiga si el menú està obert
  // per gestionar correctament Esc / botó enrere sense sortir del modal.
  // Tipat igual que el `useState` real de RadarModal (Dispatch<SetStateAction<boolean>>),
  // no una simple (show: boolean) => void, perquè useMapLifecycle ho exigeix.
  showLayerMenu: boolean;
  setShowLayerMenu: Dispatch<SetStateAction<boolean>>;
}

export default function RadarMap({ lat, lon, isActive, showLayerMenu, setShowLayerMenu }: RadarMapProps) {
  // L'idioma de l'app (usePreferences().lang, vegeu src/i18n.ts).
  const { t, lang } = useTranslation();

  // Una sola font de radar: LibreWXR, o RainViewer si LibreWXR no respon o hi és encallat (useRadarSources).
  const { loading, error, mapData: radarData, fetchRadarData } = useRadarSources(lat, lon);

  const BASE_LAYERS: Record<BaseLayerType, BaseLayerConfig> = useMemo(() => ({
    dark: { name: t('baseDark', 'Fosc'), url: `https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, attribution: '&copy; Mapbox' },
    light: { name: t('baseLight', 'Clar'), url: `https://api.mapbox.com/styles/v1/mapbox/light-v11/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`, attribution: '&copy; Mapbox' },
    relief: { name: t('baseRelief', 'Relleu'), url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri' },
    sat_optic: { name: t('baseSat', 'Satèl·lit'), url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri' },
    black_marble: { name: t('baseNightMap', 'Terra de Nit (NASA)'), url: getBlackMarbleUrl(), attribution: '&copy; NASA GIBS' }
  }), [t]);

  // Estats UI Locals
  // Les capes s'obren com l'usuari les va deixar (radarLayerPrefs); el
  // satèl·lit HD, el que cobreix aquest lloc.
  const [initialLayers] = useState(() => loadRadarLayers(lat, lon));
  const [activeBaseLayer, setActiveBaseLayer] = useState<BaseLayerType>(initialLayers.base);
  const [showAttribution, setShowAttribution] = useState(false);
  const [overlays, setOverlays] = useState<Overlays>(initialLayers.overlays);

  useEffect(() => {
    saveRadarLayers(activeBaseLayer, overlays);
  }, [activeBaseLayer, overlays]);

  // Referències essencials per als Hooks
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const timeDisplayRef = useRef<HTMLSpanElement>(null);
  const overlaysRef = useRef<Overlays>(overlays);
  const currentFrameTimestampRef = useRef<number | null>(null);

  // Sempre en 24 h i en l'idioma de l'app: abans era el del mòbil i, en anglès, sortia «05:00 PM», que no cap a la
  // targeta de l'hora dels controls.
  const formatTime = useCallback((ts?: number | null) => {
    if (ts === null || ts === undefined || isNaN(ts)) return "--:--";
    return new Date(ts * 1000).toLocaleTimeString(getSafeLocale(lang), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }, [lang]);

  // Capes independents (pluja, llamps, nit...). Els núvols van per setCloudSource.
  const toggleOverlay = useCallback((key: OverlayToggleKey) => {
    setOverlays(prev => {
      const next = { ...prev, [key]: !prev[key] };
      overlaysRef.current = next;
      return next;
    });
  }, []);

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
      overlaysRef.current = next;
      return next;
    });
  }, []);

  // Satèl·lit HD de la ubicació consultada: el que el menú tria en passar a HD.
  const homeHdAgency = useMemo(() => hdAgencyForPoint(lat, lon), [lat, lon]);
  // Font d'Airmass del lloc consultat: MSG a la seva zona, el mosaic a la resta.
  const homeAirmassSource = useMemo(() => airmassSourceForPoint(lat, lon), [lat, lon]);
  const airmassSourceRef = useRef(homeAirmassSource);
  useEffect(() => {
    airmassSourceRef.current = homeAirmassSource;
  }, [homeAirmassSource]);

  // --- ARRANQUEN ELS NOUS HOOKS (CLEAN ARCHITECTURE) ---

  const { mapRef, webglKey, styleReadyRef, syncLayersState } = useMapLifecycle({
    mapContainerRef,
    lat,
    lon,
    activeBaseLayer,
    BASE_LAYERS,
    overlaysRef,
    setShowLayerMenu,
    syncAtmosphere: () => syncAtmosphere(),
    syncLighting: (ts: number | null) => syncLighting(ts),
    fetchRadarData,
    lang
  });

  const { syncAtmosphere, syncLighting } = useAstroEngine({
    mapRef,
    lat,
    lon,
    activeBaseLayer,
    currentFrameTimestampRef,
    styleReadyRef
  });

  // Hores pròpies de cada satèl·lit HD i dels llamps: només es demanen amb la
  // capa activa.
  const { timelineRef: hdTimelineRef, version: hdTimelineVersion } = useHdTimeline(overlays.hdMeteosat);
  const { timelineRef: goesTimelineRef, version: goesTimelineVersion } = useGibsTimeline('goes', overlays.hdGoes);
  const { timelineRef: himawariTimelineRef, version: himawariTimelineVersion } = useGibsTimeline('himawari', overlays.hdHimawari);
  const gibsTimelineRefs = useMemo(() => ({ goes: goesTimelineRef, himawari: himawariTimelineRef }), [goesTimelineRef, himawariTimelineRef]);
  const { timelineRef: lightningTimelineRef, version: lightningTimelineVersion } = useLightningTimeline(overlays.lightning);
  const { timelineRef: americasLightningTimelineRef, version: americasLightningTimelineVersion } = useAmericasLightningTimeline(overlays.lightning);
  const { timelineRef: airmassTimelineRef, version: airmassTimelineVersion } = useAirmassTimeline(overlays.airmass);

  const {
    isPlaying, pausePlayback, framesCount, currentFrameTimestamp, frameIndex, frameTimes, seekFrame,
    injectLayersIntoMap, togglePlay, setAnimationActive, applyFrameVisibility,
    refreshHdTimeline, refreshLightningTimeline, resetLayerBookkeeping, radarFramesRef, currentFrameIndexRef
  } = useRadarAnimation({
    mapRef,
    overlaysRef,
    currentFrameTimestampRef,
    timeDisplayRef,
    formatTime,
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
    overlays,
    styleReadyRef
  });

  // Hora de la imatge d'Airmass del fotograma que es veu, per a la llegenda: el
  // mosaic global surt cada 3 h i pot tenir unes quantes hores.
  const [airmassTime, setAirmassTime] = useState<string | null>(null);
  useEffect(() => {
    const state = airmassTimelineRef.current;
    const known = overlays.airmass && currentFrameTimestamp !== null && (state.status === 'ready' || state.status === 'failed');
    const target = known ? computeAirmassSlot(currentFrameTimestamp, state.timeline, state.nowSec, homeAirmassSource) : null;
    setAirmassTime(target ? formatTime(target.slot) : null);
  }, [overlays.airmass, currentFrameTimestamp, airmassTimelineVersion, homeAirmassSource, airmassTimelineRef, formatTime]);

  // Masses d'aire en superfície: temperatura a 2 m del model, a l'hora del fotograma que es veu.
  const showSurfaceTemp = overlays.airmass && overlays.airmassSurface;
  // Amb la temperatura en superfície, el radar de LibreWXR es pinta amb la rampa de sobre la temperatura
  // (useRadarAnimation); RainViewer no la pot servir i hi continua amb la seva paleta.
  const radarPalette = radarData && /rainviewer\.com/i.test(radarData.host) ? 'rainviewer'
    : showSurfaceTemp ? 'overTemperature' : 'nexrad';
  const surfaceTemp = useSurfaceTemperature({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: showSurfaceTemp,
    lat,
    lon,
    frameTimestamp: currentFrameTimestamp
  });
  // Isobares de l'ECMWF a l'hora del fotograma: blanques, i fosques sobre el mapa clar i el relleu. Les lletres de
  // les altes i les baixes, les de l'idioma (A/B, H/L, A/D).
  const highLetter = t('isobarHighLetter', 'A');
  const lowLetter = t('isobarLowLetter', 'B');
  const isobarLetters = useMemo(() => ({ high: highLetter, low: lowLetter }), [highLetter, lowLetter]);
  const isobars = useIsobars({
    mapRef,
    styleReadyRef,
    webglKey,
    enabled: overlays.isobars,
    level: overlays.isobarsUpper ? 'upper' : 'surface',
    frameTimestamp: currentFrameTimestamp,
    theme: isobarThemeFor(activeBaseLayer, overlays),
    letters: isobarLetters
  });

  // --- CONNECTORS FILLS (PONT ENTRE HOOKS) ---

  // 0. Mapa nou (pèrdua de context WebGL): les capes del mapa destruït ja no
  // existeixen. L'efecte 2 també depèn de webglKey i, quan el mapa nou acaba
  // de carregar, torna a crear les capes de la finestra actual.
  useEffect(() => {
    resetLayerBookkeeping();
  }, [webglKey, resetLayerBookkeeping]);

  // 1. Dades Noves (Injecció)
  useEffect(() => {
    if (radarData && mapRef.current) {
      injectLayersIntoMap(radarData);
    }
  }, [radarData, injectLayersIntoMap, mapRef]);

  // 2. Sincronització global quan canvien els overlays, la baseLayer o el
  // mapa (webglKey). syncLayersState és estable: no s'executa a cada render.
  useEffect(() => {
    syncLayersState(
      overlays,
      activeBaseLayer,
      applyFrameVisibility,
      currentFrameIndexRef.current,
      radarFramesRef.current.length
    );
  }, [activeBaseLayer, overlays, webglKey, syncLayersState, applyFrameVisibility, currentFrameIndexRef, radarFramesRef]);

  // 2b. Franges HD noves (/hd/meteosat/latest, /hd/goes/latest,
  // /hd/himawari/latest) i d'Airmass (/airmass/latest).
  useEffect(() => {
    if (hdTimelineVersion + goesTimelineVersion + himawariTimelineVersion + airmassTimelineVersion > 0) refreshHdTimeline();
  }, [hdTimelineVersion, goesTimelineVersion, himawariTimelineVersion, airmassTimelineVersion, refreshHdTimeline]);

  // 2c. Franges de llamps noves (/lightning/latest i /lightning/americas/latest).
  useEffect(() => {
    if (lightningTimelineVersion + americasLightningTimelineVersion > 0) refreshLightningTimeline();
  }, [lightningTimelineVersion, americasLightningTimelineVersion, refreshLightningTimeline]);

  // 3. Gestió del Cicle de Vida Play/Pause vinculat a `isActive`
  useEffect(() => {
    if (!isActive) {
      const t = setTimeout(() => { pausePlayback(); }, 0);
      return () => clearTimeout(t);
    }
  }, [isActive, pausePlayback]);

  useEffect(() => {
    setAnimationActive(isPlaying && isActive);
  }, [isPlaying, isActive, setAnimationActive]);


  return (
    <div className="relative w-full h-full min-h-0 overflow-hidden bg-[#020308] select-none [transform:translateZ(0)]">

      <RadarOverlays
        loading={loading}
        error={error}
        onForceSync={() => fetchRadarData(true)}
      />

      <div key={`mapbox-phoenix-${webglKey}`} ref={mapContainerRef} className="w-full h-full" />

      {/* Per sobre dels controls de reproducció (64 px; la barra de temps és dins la targeta de l'hora). */}
      <div className="absolute bottom-[calc(max(env(safe-area-inset-bottom,24px),24px)+72px)] left-[max(env(safe-area-inset-left,10px),10px)] z-[999] flex flex-col items-start gap-1.5 pointer-events-none">
        {showAttribution && (
          <>
            <a
              href="https://librewxr.net/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('openBrowser')}
              className="flex flex-col gap-0.5 px-2.5 py-1.5 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
            >
              <span className="text-[10px] font-mono uppercase tracking-wider leading-none">{t('radarData')}</span>
              <span className="text-[10px] font-mono opacity-70 leading-none">{t('radarFail')}</span>
            </a>
            {/* Atribució obligatòria de Mapbox i OpenStreetMap (mapes Fosc/Clar, relleu 3D i etiquetes). */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200">
              <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300 transition-colors">© Mapbox</a>
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300 transition-colors">© OpenStreetMap</a>
            </div>
            {/* Atribució obligatòria de la imatge Meteosat (capa HD). */}
            <a
              href="https://www.eumetsat.int/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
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
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
            >
              NASA GIBS · NOAA/NESDIS · GOES (CIRA) · Himawari (JMA)
            </a>
            {/* Aire fred (Airmass): RGB d'EUMETSAT; el mosaic global hi suma
                les dades de GOES (NOAA) i Himawari (JMA). */}
            <a
              href="https://view.eumetsat.int/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
            >
              Airmass RGB: EUMETSAT · GOES (NOAA) · Himawari (JMA)
            </a>
            {/* Llamps d'Amèrica: densitat de NOAA nowCOAST (xarxes NLDN i GLD360). */}
            <a
              href="https://nowcoast.noaa.gov/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
            >
              NOAA nowCOAST · NLDN/GLD360
            </a>
            {/* Masses d'aire en superfície i isobares: camps dels models d'Open-Meteo (CC BY 4.0). */}
            <a
              href="https://open-meteo.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-black/30 backdrop-blur-md border border-white/10 text-[10px] font-mono leading-none text-slate-400 hover:text-cyan-300 hover:border-white/20 transition-colors pointer-events-auto animate-in fade-in slide-in-from-bottom-1 duration-200"
            >
              {t('surfaceTempAttribution', 'Temperatura: Open-Meteo (CC BY 4.0)')}
            </a>
          </>
        )}
        {/* Llegenda plegable: pluja i neu (amb la capa de precipitació), llamps i Airmass. */}
        <RadarLegend
          showPrecip={overlays.precip}
          showLightning={overlays.lightning}
          palette={radarPalette}
          showAirmass={overlays.airmass && !overlays.airmassSurface}
          airmassTime={airmassTime}
          showSurfaceTemp={showSurfaceTemp}
          surfaceTempModel={surfaceTemp.label}
          surfaceTempTime={surfaceTemp.validSec !== null ? formatTime(surfaceTemp.validSec) : null}
          surfaceTempState={surfaceTemp.state}
          showIsobars={overlays.isobars}
          isobarStep={isobars.step}
          isobarUpper={isobars.level === 'upper'}
          isobarTime={isobars.validSec !== null ? formatTime(isobars.validSec) : null}
          isobarState={isobars.state}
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

      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none z-10 flex items-center justify-center">
        <div className="absolute inset-0 bg-cyan-400/20 rounded-full animate-ping"></div>
        <div className="w-1.5 h-1.5 bg-cyan-400 rounded-full shadow-[0_0_12px_rgba(6,182,212,1)]"></div>
        <div className="absolute w-6 h-6 border border-cyan-500/30 rounded-full"></div>
      </div>

      <RadarLayerMenu
        showLayerMenu={showLayerMenu}
        setShowLayerMenu={setShowLayerMenu}
        activeBaseLayer={activeBaseLayer}
        setActiveBaseLayer={setActiveBaseLayer}
        overlays={overlays}
        toggleOverlay={toggleOverlay}
        cloudSource={getCloudSource(overlays)}
        setCloudSource={setCloudSource}
        homeHdAgency={homeHdAgency}
        homeAirmassSource={homeAirmassSource}
        baseLayers={BASE_LAYERS}
      />

      <RadarPlaybackControls
        isPlaying={isPlaying}
        togglePlay={togglePlay}
        framesCount={framesCount}
        currentFrameTimestamp={currentFrameTimestamp}
        formatTime={formatTime}
        loading={loading}
        onRefresh={() => fetchRadarData(true)}
        timeDisplayRef={timeDisplayRef}
        frameIndex={frameIndex}
        frameTimes={frameTimes}
        onSeek={seekFrame}
      />

    </div>
  );
}