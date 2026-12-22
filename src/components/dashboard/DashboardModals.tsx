import { lazy, Suspense } from 'react';

// 1. IMPORTEM EL CONTEXT
import { useAppContext, useModals } from '../../context/AppContext';
import type { LocationMeta } from '../../types/weatherLogicTypes';
import { getCurrentUV } from '../../utils/uvIndexUtils';
import { getCurrentDewPoint } from '../../utils/weatherMath';
import { loadSolarModal } from '../solar/preloadSolarModal';
import { SolarModalSkeleton } from '../solar/SolarModalSkeleton';
import { formatCoordsText } from '../../utils/placeLink';

// Lazy loading dels modals (es manté igual)
const DayDetailModal = lazy(() => import('../DayDetailModal'));
const RadarModal = lazy(() => import('../RadarModal'));
const RegionalModelModal = lazy(() => import('../RegionalModelModal'));
// Cicle solar: el mateix import() memoritzat que la precàrrega de la targeta (pointerdown/focus).
const SolarModal = lazy(loadSolarModal);
const MoonModal = lazy(() => import('../MoonModal'));
const StormModal = lazy(() => import('../StormModal'));
const AqiModal = lazy(() => import('../AqiModal'));
const UvModal = lazy(() => import('../UvModal'));
const PressureModal = lazy(() => import('../PressureModal'));
const ComfortModal = lazy(() => import('../ComfortModal'));
const VisibilityModal = lazy(() => import('../VisibilityModal'));
const CloudLayersModal = lazy(() => import('../CloudLayersModal'));
const SnowLevelModal = lazy(() => import('../SnowLevelModal'));
const WindModal = lazy(() => import('../WindModal'));
const TemperatureModal = lazy(() => import('../TemperatureModal'));
const SharePositionSheet = lazy(() => import('../SharePositionSheet'));
const SettingsSheet = lazy(() => import('../SettingsSheet'));
const PlanetExtremesModal = lazy(() => import('../planet/PlanetExtremesModal'));

// JA NO NECESSITEM INTERFACE PROPS NI TIPUS COMPLEXOS

export const DashboardModals = () => {
    // 2. RECUPEREM DADES DEL CONTEXT
    const { state, actions, flags, t } = useAppContext();
    const modals = useModals();
    const { weatherData, aqiData, calculations, sharedPlace } = state;

    // L'idioma del radar (src/i18n.ts) ja el sincronitza useAppController des de l'arrencada (useI18nLanguageSync).

    // «Configuració» no depèn de cap previsió: s'obre també mentre se'n carrega una.
    const settingsSheet = modals.showSettings && (
        <SettingsSheet
            t={t}
            lang={flags.lang}
            onLangChange={actions.setLang}
            langDisabled={state.loading}
            onClose={() => actions.setShowSettings(false)}
        />
    );

    // Protecció: Si no hi ha dades, no podem mostrar modals de detall
    if (!weatherData) return settingsSheet ? <Suspense fallback={null}>{settingsSheet}</Suspense> : null;

    // Forcem el tipatge de location per corregir la pèrdua d'inferència del compilador
    const loc = weatherData.location as LocationMeta | undefined;

    return (
        <>
        <Suspense fallback={null}>
            {modals.selectedDayIndex !== null && (
                <DayDetailModal 
                    weatherData={weatherData} 
                    selectedDayIndex={modals.selectedDayIndex} 
                    onClose={() => actions.setSelectedDayIndex(null)} 
                    onSelectDay={actions.setSelectedDayIndex}
                    unit={flags.unit} 
                    lang={flags.lang} 
                />
            )}
            {modals.showRegionalModel && flags.activeRegionalModel && (
                <RegionalModelModal
                    lat={loc?.latitude || 0}
                    lon={loc?.longitude || 0}
                    model={flags.activeRegionalModel}
                    onClose={() => actions.setShowRegionalModel(false)}
                    lang={flags.lang}
                    weatherData={weatherData}
                />
            )}
            {modals.showSolarModal && (
                // Només el Solar té esquelet propi: la resta segueix amb fallback={null}.
                <Suspense fallback={<SolarModalSkeleton lang={flags.lang} onClose={() => actions.setShowSolarModal(false)} />}>
                    <SolarModal
                        weatherData={weatherData}
                        onClose={() => actions.setShowSolarModal(false)}
                        lang={flags.lang}
                    />
                </Suspense>
            )}
            {modals.showMoonModal && (
                <MoonModal
                    weatherData={weatherData}
                    onClose={() => actions.setShowMoonModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showStormModal && (
                <StormModal
                    weatherData={weatherData}
                    freezingLevel={calculations.currentFreezingLevel ?? null}
                    onClose={() => actions.setShowStormModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showAqiModal && (
                <AqiModal
                    aqiData={aqiData}
                    pending={state.aqiPending}
                    onClose={() => actions.setShowAqiModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showUvModal && (
                <UvModal
                    weatherData={weatherData}
                    currentUV={getCurrentUV(weatherData)}
                    onClose={() => actions.setShowUvModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showPressureModal && (
                <PressureModal
                    weatherData={weatherData}
                    onClose={() => actions.setShowPressureModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showComfortModal && (
                <ComfortModal
                    weatherData={weatherData}
                    currentDewPoint={getCurrentDewPoint(weatherData.current?.temperature_2m, weatherData.current?.relative_humidity_2m)}
                    onClose={() => actions.setShowComfortModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showVisibilityModal && (
                <VisibilityModal
                    weatherData={weatherData}
                    effectiveCode={calculations.effectiveWeatherCode}
                    onClose={() => actions.setShowVisibilityModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showCloudLayersModal && (
                <CloudLayersModal
                    weatherData={weatherData}
                    onClose={() => actions.setShowCloudLayersModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showSnowLevelModal && (
                <SnowLevelModal
                    freezingLevel={calculations.currentFreezingLevel ?? null}
                    snowInversion={calculations.currentSnowInversion === true}
                    chartDataFull={calculations.chartDataFull || []}
                    unit={flags.unit}
                    onClose={() => actions.setShowSnowLevelModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.showWindModal && (
                <WindModal
                    weatherData={weatherData}
                    onClose={() => actions.setShowWindModal(false)}
                    onOpenMap={() => actions.setShowWindMap(true)}
                    lang={flags.lang}
                />
            )}
            {modals.showTemperatureModal && (
                <TemperatureModal
                    weatherData={weatherData}
                    unit={flags.unit}
                    onClose={() => actions.setShowTemperatureModal(false)}
                    lang={flags.lang}
                />
            )}
            {modals.planetModal !== null && (
                <PlanetExtremesModal
                    lang={flags.lang}
                    unit={flags.unit}
                    entry={modals.planetModal}
                    place={loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)
                        ? { name: loc.name, lat: loc.latitude, lon: loc.longitude }
                        : null}
                    onClose={() => actions.setPlanetModal(null)}
                />
            )}
            {/* "Què vols compartir?": només amb la posició del GPS (vegeu useAppActions.handleSharePlace) */}
            {modals.showShareSheet && sharedPlace?.origin === 'gps' && (
                <SharePositionSheet
                    coords={formatCoordsText(sharedPlace.latitude, sharedPlace.longitude)}
                    placeName={sharedPlace.name}
                    texts={t.share}
                    closeLabel={t.closeWindow}
                    onSharePosition={actions.shareMyPosition}
                    onShareWeatherOnly={actions.shareWeatherOnly}
                    onCopyCoords={actions.copyCoordinates}
                    onClose={() => actions.setShowShareSheet(false)}
                />
            )}
            {settingsSheet}
        </Suspense>
        {/* Radar i Vent tenen botó propi a la barra, però són el mateix modal (un sol mapa): s'obre en el mode triat.
            Va l'últim perquè, amb la mateixa capa (z-100), quedi a sobre: el detall del vent obre el mapa per sobre seu.
            I en un Suspense propi: la primera vegada, mentre es baixa el seu codi, el de dalt amagava i tornava a mostrar
            el detall del vent, que en tornar bloquejava (inert) el mapa acabat d'obrir. */}
        <Suspense fallback={null}>
            {(modals.showRadar || modals.showWindMap) && (
                <RadarModal
                    lat={loc?.latitude || 0}
                    lon={loc?.longitude || 0}
                    initialView={modals.showWindMap ? 'wind' : 'radar'}
                    timezone={weatherData.timezone}
                    utcOffsetSec={weatherData.utc_offset_seconds}
                    onClose={() => { actions.setShowRadar(false); actions.setShowWindMap(false); }}
                />
            )}
        </Suspense>
        </>
    );
};