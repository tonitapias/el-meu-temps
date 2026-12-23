// RadarModal.tsx
import { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useAfterFirstPaint } from '../hooks/useAfterFirstPaint';
import { afterNextPaint } from '../utils/afterNextPaint';
import { X } from 'lucide-react';
import { useTranslation } from '../i18n';
import RadarMap, { type RadarMapView } from './RadarMap';
import { RadarViewTabs, RadarViewTitle } from './radar/RadarViewTabs';
import type { MapSpan } from './radar/MapSpanToggle';
import { useMinWidth } from './solar/useMinWidth';
import { pushHistoryLevel, removeHistoryLevel } from '../hooks/useModalHistory';
import { placeZone } from '../utils/placeClock';

interface RadarModalProps {
  lat: number;
  lon: number;
  /** Amb quin mapa s'obre: el botó Radar o el botó Vent de la barra de pestanyes. */
  initialView?: RadarMapView;
  /** El fus del lloc, com el dona Open-Meteo: les hores del mapa són les d'allà. */
  timezone?: unknown;
  utcOffsetSec?: unknown;
  onClose: () => void;
}

export default function RadarModal({ lat, lon, initialView = 'radar', timezone, utcOffsetSec, onClose }: RadarModalProps) {
  const { t } = useTranslation();
  const zone = useMemo(() => placeZone(timezone, utcOffsetSec), [timezone, utcOffsetSec]);
  
  const [activeView, setActiveView] = useState<RadarMapView>(initialView);
  // Per sota de 360 px la barra de pestanyes no té botó Vent (no hi cap): aquí dins hi ha les pestanyes Radar i Vent,
  // com abans. A partir de 360 px cada mapa té el seu botó i la capçalera només diu quin és el que s'ha obert.
  const canSwitch = !useMinWidth('(min-width: 360px)');
  // Quan s'obre el mapa de vent: la seva barra de previsió comença a l'hora en punt més propera.
  const [windOpenedAtSec, setWindOpenedAtSec] = useState(() => Date.now() / 1000);
  const changeView = useCallback((view: RadarMapView) => {
    if (view === 'wind') setWindOpenedAtSec(Date.now() / 1000);
    setActiveView(view);
  }, []);
  // La projecció que hi ha al radar (0, cap): la capçalera ho diu.
  const [projectionMinutes, setProjectionMinutes] = useState(0);
  // Quines hores es miren al radar: amb la temperatura a 6 dies o les últimes 24 h del satèl·lit, la capçalera no pot dir
  // «En directe».
  const [radarSpan, setRadarSpan] = useState<MapSpan>('radar');
  const panelId = useId();
  const tabIdPrefix = useId();
  const onCloseRef = useRef(onClose);
  // Focus dins el diàleg i Tab que hi dona la volta, com «Com funciona» (auditoria d'UX del 16/11/2026, M7).
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(true, dialogRef);

  const [showLayerMenu, setShowLayerMenu] = useState(false);
  const layerMenuHistoryPushedRef = useRef(false);
  const leftoverMenuEntryRef = useRef(false);
  
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // INP: el mapa (new mapboxgl.Map i els seus primers frames) es munta un cop pintada la carcassa. Si es muntava amb
  // el modal, React el creava dins del mateix clic i no es veia res fins al cap de ~350 ms al PC (0,6-0,8 s amb la CPU
  // d'un mòbil modest, mesurat a producció el 27/11/2026).
  const mapReady = useAfterFirstPaint();

  // Tancar també va en dos temps: primer el modal s'amaga (aquest frame), i després es desmunta (map.remove() i tornar
  // a pintar el tauler), en una tasca a part. Si no, un «enrere» o Esc podia trigar fins a 1 s a fer-se veure.
  const [closing, setClosing] = useState(false);
  const cancelCloseRef = useRef<(() => void) | null>(null);
  const closeAfterPaint = useCallback(() => {
    if (cancelCloseRef.current) return; // ja s'està tancant
    setClosing(true);
    cancelCloseRef.current = afterNextPaint(() => onCloseRef.current());
  }, []);
  useEffect(() => () => cancelCloseRef.current?.(), []);

  const handleTacticalClose = useCallback(() => {
    if (window.history.state?.modalId === 'radarLive') {
      window.history.back();
    } else {
      closeAfterPaint();
    }
  }, [closeAfterPaint]);

  const handleFullClose = useCallback(() => {
    if (window.history.state?.modalId === 'radarLive') {
      window.history.go(layerMenuHistoryPushedRef.current ? -2 : -1);
      layerMenuHistoryPushedRef.current = false;
    } else {
      closeAfterPaint();
    }
  }, [closeAfterPaint]);

  // Risc Zero: Cicle de vida de la History API.
  // El pushState és idempotent (només l'apliquem si encara no hi som) perquè
  // React.StrictMode munta aquest efecte, el desmunta i el torna a muntar de
  // seguida en dev. Un cleanup que fes `history.go(-1)` aquí acabava sent una
  // crida asíncrona que es resolia DESPRÉS del segon muntatge, corrompent la
  // pila real (popstate fantasma amb state:null just en obrir el modal). Per
  // això el cleanup ja NO toca l'historial: totes les vies reals de tancament
  // (Esc/enrere via handleTacticalClose, botó X via handleFullClose) ja fan
  // la seva pròpia navegació ABANS de cridar onClose, així que quan aquest
  // efecte es desmunta de veritat l'historial ja és correcte.
  // Per sobre d'un altre modal (el detall del vent obre el mapa de vent): el radar ocupa el cim de la pila de
  // useModalHistory mentre és obert. Així l'«enrere» que el tanca no tanca també el modal de sota, que en mirar la pila
  // veu que no és el de dalt. El radar gestiona el seu historial pel seu compte (vegeu més avall).
  useEffect(() => {
    const level = pushHistoryLevel();
    return () => removeHistoryLevel(level);
  }, []);

  useEffect(() => {
    // Es torna al valor d'abans, no a '': si s'ha obert des d'un altre modal, aquest encara bloqueja l'scroll.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    if (window.history.state?.modalId !== 'radarLive') {
      window.history.pushState({ modalId: 'radarLive' }, '');
    } else if (window.history.state.layerMenu && !leftoverMenuEntryRef.current) {
      // La pàgina es va recarregar amb el menú de capes obert: l'historial encara en té l'entrada, però el menú no hi
      // és. Se'n torna a la del radar. Un sol cop (el ref): amb StrictMode aquest efecte s'executa dues vegades abans
      // que arribi el popstate, i dos retrocessos tancarien el radar.
      leftoverMenuEntryRef.current = true;
      window.history.back();
    }

    const handlePopState = (e: PopStateEvent) => {
      const state = e.state as { modalId?: string; layerMenu?: boolean } | null;

      if (state?.modalId === 'radarLive' && state?.layerMenu) {
        layerMenuHistoryPushedRef.current = true;
        setShowLayerMenu(true);
        return;
      }

      if (state?.modalId === 'radarLive') {
        layerMenuHistoryPushedRef.current = false;
        setShowLayerMenu(false);
        return;
      }

      closeAfterPaint();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleTacticalClose();
    };
    
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleTacticalClose, closeAfterPaint]);

  useEffect(() => {
    if (showLayerMenu) {
      // Si s'ha obert perquè s'ha arribat a la seva entrada («endavant», handlePopState), ja hi és: amb una altra a
      // sobre, en tancar-lo s'aterrava a la primera i es tornava a obrir, sense fi.
      if (!layerMenuHistoryPushedRef.current) window.history.pushState({ modalId: 'radarLive', layerMenu: true }, '');
      layerMenuHistoryPushedRef.current = true;
    } else if (layerMenuHistoryPushedRef.current) {
      if (window.history.state?.layerMenu) {
        window.history.back();
      }
      layerMenuHistoryPushedRef.current = false;
    }
  }, [showLayerMenu]);

  const isRadar = activeView === 'radar';
  
  const MATRIX_BG = `absolute inset-0 z-0 opacity-[0.04] pointer-events-none bg-[linear-gradient(to_right,#ffffff_1px,transparent_1px),linear-gradient(to_bottom,#ffffff_1px,transparent_1px)] bg-[size:16px_16px]`;

  return (
    // Sense backdrop-blur (ni aquí ni a la capçalera ni als botons): al mòbil el panell opac el tapava del tot, i a partir
    // de 640 px el difuminat del tauler a pantalla completa es tornava a calcular a cada fotograma del mapa.
    // Al marge del PC el vel passa de /85 a /90 perquè el tauler de sota no es llegeixi nítid.
    // Sense duration-*: a Tailwind, tot sol ja anima qualsevol canvi. En girar el mòbil animava els marges (sm:p-4), Mapbox es
    // mesurava al principi i el mapa es quedava amb una franja buida a la dreta.
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="radar-modal-title" className={`fixed inset-0 z-[100] flex flex-col sm:p-4 md:p-6 lg:p-8 bg-[#020308]/95 sm:bg-[#020308]/90 select-none [transform:translateZ(0)] ${closing ? 'invisible' : ''}`}>
      
      {/* h-full (100 % de l'overlay) i no 100dvh: als motors sense dvh el full es col·lapsava a la
          capçalera i el mapa quedava a 0 px d'alçada. */}
      <div className="w-full h-full max-w-7xl mx-auto flex flex-col bg-[#020308] sm:bg-[#050810] sm:rounded-[2rem] border-0 sm:border border-white/10 shadow-[0_0_80px_rgba(0,0,0,0.95)] relative overflow-hidden ring-1 ring-white/5">
        
        <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
          <div className={MATRIX_BG}></div>
          <div className={`absolute -top-32 left-1/2 -translate-x-1/2 w-[150%] sm:w-3/4 h-64 bg-gradient-to-b ${isRadar ? 'from-cyan-500/20' : 'from-emerald-500/20'} to-transparent blur-[80px] transition-colors duration-700`}></div>
        </div>

        {/* Capçalera d'una sola fila: el mapa obert (o, per sota de 360 px, les dues pestanyes; cada una diu de quan és
            el que s'hi veu) i tancar. Abans hi havia, a més, un títol, una insígnia i un subtítol que repetien la
            pestanya triada; les fonts són al botó d'informació del mapa. */}
        <header className="px-3 pb-2.5 pt-[max(env(safe-area-inset-top,10px),10px)] sm:px-5 sm:py-4 border-b border-white/10 flex items-center gap-2 sm:gap-3 shrink-0 z-30 bg-[#050810]/70 relative shadow-[0_4px_32px_rgba(0,0,0,0.5)]">
          {canSwitch ? (
            <>
              {/* Títol del diàleg per al lector de pantalla (a la vista, el diu la pestanya triada). */}
              <h3 id="radar-modal-title" className="sr-only">{isRadar ? t('radarTitle') : t('windTitle')}</h3>
              <RadarViewTabs view={activeView} onChange={changeView} panelId={panelId} idPrefix={tabIdPrefix} span={radarSpan} />
            </>
          ) : (
            <RadarViewTitle view={activeView} projectionMinutes={projectionMinutes} span={radarSpan} id="radar-modal-title" />
          )}
          <button
            type="button"
            onClick={handleFullClose}
            className="shrink-0 ml-auto flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 bg-black/40 border border-white/15 rounded-xl sm:rounded-2xl text-slate-200 hover:bg-rose-500/20 hover:border-rose-500/50 hover:text-rose-400 active:bg-rose-500/20 active:border-rose-500/50 active:text-rose-400 transition-colors shadow-[0_4px_12px_rgba(0,0,0,0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/80"
            aria-label={t('closeWindow')}
          >
            <X className="w-6 h-6 sm:w-5 sm:h-5" />
          </button>
        </header>

        <div className="flex-1 min-h-0 w-full relative z-10 bg-[#020308]">
          
          {/* Radar i vent són el mateix mapa (abans el vent era un iframe de Windy): canviar de pestanya no torna a
              carregar el mapa ni en fa un segon, i es veu la mateixa zona. */}
          <div
            id={panelId}
            role={canSwitch ? 'tabpanel' : undefined}
            aria-labelledby={canSwitch ? `${tabIdPrefix}-${activeView}` : undefined}
            className="absolute inset-0 z-20"
          >
             {mapReady && (
               <RadarMap
                 lat={lat}
                 lon={lon}
                 view={activeView}
                 windOpenedAtSec={windOpenedAtSec}
                 showLayerMenu={showLayerMenu}
                 setShowLayerMenu={setShowLayerMenu}
                 onProjectionChange={setProjectionMinutes}
                 onSpanChange={setRadarSpan}
                 zone={zone}
               />
             )}
          </div>

        </div>

      </div>
    </div>
  );
}