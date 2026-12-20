// src/hooks/useViewState.ts
import { useState, useEffect, useCallback, useMemo, startTransition } from 'react';
import { useModalHistory } from './useModalHistory';
import { NOTIFICATION_TYPES } from '../constants/errorConstants';
import type { PlanetEntry } from '../utils/planetNav';



// Definim tipus per a les notificacions per tenir-ho més endreçat
export type NotificationState = {
    type: typeof NOTIFICATION_TYPES[keyof typeof NOTIFICATION_TYPES];
    msg: string;
} | null;

export function useViewState() {
    // --- 1. Estat Global d'UI ---
    const [now, setNow] = useState<Date>(new Date());
    const [showDebug, setShowDebug] = useState(false);
    const [notification, setNotification] = useState<NotificationState>(null);

    // --- 2. Estat de Modals ---
    const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
    const [showRadar, setShowRadar] = useState(false);
    // El mapa de vent: el mateix modal que el radar (RadarModal), obert en mode vent pel botó Vent de la barra.
    const [showWindMap, setShowWindMap] = useState(false);
    const [showRegionalModel, setShowRegionalModel] = useState(false);
    const [showSolarModal, setShowSolarModal] = useState(false);
    const [showMoonModal, setShowMoonModal] = useState(false);
    const [showStormModal, setShowStormModal] = useState(false);
    const [showAqiModal, setShowAqiModal] = useState(false);
    const [showUvModal, setShowUvModal] = useState(false);
    const [showPressureModal, setShowPressureModal] = useState(false);
    const [showComfortModal, setShowComfortModal] = useState(false);
    const [showVisibilityModal, setShowVisibilityModal] = useState(false);
    const [showCloudLayersModal, setShowCloudLayersModal] = useState(false);
    const [showSnowLevelModal, setShowSnowLevelModal] = useState(false);
    const [showWindModal, setShowWindModal] = useState(false);
    const [showTemperatureModal, setShowTemperatureModal] = useState(false);
    // Detall d'«Extrems del planeta»: null tancat; si no, la pantalla amb què s'obre (la llista o una fitxa).
    const [planetModal, setPlanetModal] = useState<PlanetEntry | null>(null);
    // Finestra "Què vols compartir?": només amb la posició del GPS (vegeu useAppActions.handleSharePlace).
    const [showShareSheet, setShowShareSheet] = useState(false);
    // Full «Configuració» (engranatge de la capçalera del tauler): idioma, «Com funciona» i buidar la memòria cau.
    const [showSettings, setShowSettings] = useState(false);

    // --- 3. Efectes Visuals (Rellotge) ---
    // Cada minut es torna a pintar tot el tauler (l'hora, el sol, els càlculs d'ara). Com a transició, React ho fa a
    // trossos i un toc de l'usuari ho interromp: abans, un toc que hi coincidia esperava fins que acabava (INP).
    useEffect(() => {
        const timer = setInterval(() => startTransition(() => setNow(new Date())), 60000);
        return () => clearInterval(timer);
    }, []);

    // --- 4. Gestió d'Historial (Back Button) ---
    // Això abans embrutava el controlador principal
    // NOTA: showRadar (ni showWindMap) ja NO passa per aquí. RadarModal.tsx gestiona el seu propi
    // cicle de vida d'History API (incloent el nivell niat del menú de capes),
    // i tenir també useModalHistory aquí feia que dos sistemes independents
    // competissin pel mateix esdeveniment popstate — useModalHistory tancava
    // showRadar incondicionalment davant de qualsevol "enrere", encara que
    // RadarModal només volgués baixar un nivell intern (el menú de capes).
    useModalHistory(selectedDayIndex !== null, useCallback(() => setSelectedDayIndex(null), []));
    useModalHistory(showRegionalModel, useCallback(() => setShowRegionalModel(false), []));
    useModalHistory(showSolarModal, useCallback(() => setShowSolarModal(false), []));
    useModalHistory(showMoonModal, useCallback(() => setShowMoonModal(false), []));
    useModalHistory(showStormModal, useCallback(() => setShowStormModal(false), []));
    useModalHistory(showAqiModal, useCallback(() => setShowAqiModal(false), []));
    useModalHistory(showUvModal, useCallback(() => setShowUvModal(false), []));
    useModalHistory(showPressureModal, useCallback(() => setShowPressureModal(false), []));
    useModalHistory(showComfortModal, useCallback(() => setShowComfortModal(false), []));
    useModalHistory(showVisibilityModal, useCallback(() => setShowVisibilityModal(false), []));
    useModalHistory(showCloudLayersModal, useCallback(() => setShowCloudLayersModal(false), []));
    useModalHistory(showSnowLevelModal, useCallback(() => setShowSnowLevelModal(false), []));
    useModalHistory(showWindModal, useCallback(() => setShowWindModal(false), []));
    useModalHistory(showTemperatureModal, useCallback(() => setShowTemperatureModal(false), []));
    useModalHistory(planetModal !== null, useCallback(() => setPlanetModal(null), []));
    useModalHistory(showShareSheet, useCallback(() => setShowShareSheet(false), []));
    useModalHistory(showSettings, useCallback(() => setShowSettings(false), []));

    // --- 5. Helpers d'Acció UI ---
    const toggleDebug = useCallback(() => {
        setShowDebug(prev => !prev);
        setNotification({ 
            type: NOTIFICATION_TYPES.INFO, 
            msg: !showDebug ? "Debug Mode: ACTIVAT" : "Debug Mode: DESACTIVAT" 
        });
    }, [showDebug]);

    const dismissNotification = useCallback(() => setNotification(null), []);

    // El mateix objecte mentre cap modal no s'obre ni es tanca: és el valor del context dels modals (AppContext.tsx), i
    // un objecte nou a cada render (el rellotge, dades noves...) tornaria a renderitzar els qui el llegeixen.
    const modals = useMemo(() => ({
        selectedDayIndex,
        showRadar,
        showWindMap,
        showRegionalModel,
        showSolarModal,
        showMoonModal,
        showStormModal,
        showAqiModal,
        showUvModal,
        showPressureModal,
        showComfortModal,
        showVisibilityModal,
        showCloudLayersModal,
        showSnowLevelModal,
        showWindModal,
        showTemperatureModal,
        planetModal,
        showShareSheet,
        showSettings
    }), [
        selectedDayIndex, showRadar, showWindMap, showRegionalModel, showSolarModal, showMoonModal, showStormModal, showAqiModal,
        showUvModal, showPressureModal, showComfortModal, showVisibilityModal, showCloudLayersModal, showSnowLevelModal,
        showWindModal, showTemperatureModal, planetModal, showShareSheet, showSettings
    ]);

    return {
        state: {
            now,
            showDebug,
            notification,
            modals
        },
        actions: {
            setNow,
            setShowDebug,
            toggleDebug,
            setNotification,
            dismissNotification,
            // Setters de modals
            setSelectedDayIndex,
            setShowRadar,
            setShowWindMap,
            setShowRegionalModel,
            setShowSolarModal,
            setShowMoonModal,
            setShowStormModal,
            setShowAqiModal,
            setShowUvModal,
            setShowPressureModal,
            setShowComfortModal,
            setShowVisibilityModal,
            setShowCloudLayersModal,
            setShowSnowLevelModal,
            setShowWindModal,
            setShowTemperatureModal,
            setPlanetModal,
            setShowShareSheet,
            setShowSettings
        }
    };
}