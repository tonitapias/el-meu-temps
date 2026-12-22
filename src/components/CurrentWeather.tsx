// src/components/CurrentWeather.tsx
import { getWeatherIcon } from './WeatherIcons';
import { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { WeatherUnit } from '../utils/formatters';
import { Haze } from 'lucide-react';
import { Language, TRANSLATIONS } from '../translations';
import type { TranslationMap } from '../types/weatherLogicTypes';
import { resolveDustAdvisory } from '../utils/rules/aerosolRules';
import { AirQualityData } from '../types/weather';
import { useCurrentWeatherLogic } from '../hooks/useCurrentWeatherLogic';
import type { RegionalModel } from '../constants/regionalModels';

// Sub-components "Building Blocks"
import { CurrentWeatherHeader, type SharedPositionInfo } from './current-weather/CurrentWeatherHeader';
import { formatCoordsText, googleMapsDirectionsLink, googleMapsLink, type SharedPlace } from '../utils/placeLink';
import { MainTemperatureDisplay } from './current-weather/MainTemperatureDisplay';
import { WeatherStatsGrid } from './current-weather/WeatherStatsGrid';
import { WeatherActionButtons } from './current-weather/WeatherActionButtons';
import { PlaceActions } from './current-weather/PlaceActions';
import { MATRIX_BG_RESPONSIVE as MATRIX_BG } from './widgets/widgetStyles';
import { useMinWidth } from './solar/useMinWidth';
import { localizeCountryName } from '../utils/countryName';

interface CurrentWeatherProps {
  data: ExtendedWeatherData;
  effectiveCode: number | null;
  /**
   * El tipus de temps d'ara segons el radar, quan el radar veu precipitació confirmada que la previsió no té
   * (radarNowWeatherCode): mana sobre effectiveCode a la icona i a l'etiqueta, que porta la marca del radar. Només aquí:
   * la resta de l'app (fons, IA, 24 hores...) continua amb la previsió.
   */
  radarCode?: number | null;
  /** % efectiu de núvols d'"ara": tria la variant "molt ennuvolat" de la icona i de l'etiqueta. */
  effectiveCloudCover?: number | null;
  unit: WeatherUnit;
  lang: Language;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  /** Botó Compartir (a dalt a la dreta de la targeta, vegeu CurrentWeatherHeader). Sense, no es mostra. */
  onShare?: () => void;
  /** El lloc a pantalla amb l'origen (vegeu placeForLink): una posició rebuda es mostra com a tal a la capçalera. */
  sharedPlace?: SharedPlace | null;
  onShowRadar: () => void;
  aqiData: AirQualityData | null;
  /**
   * El model d'alta resolució que fa servir la previsió (vegeu utils/regionalModelInUse.ts). Amb ell, la capçalera no en
   * posa el distintiu: el nom ja surt al botó «Hora a hora · AROME HD» del peu de l'evolució horària, l'única porta d'Ara
   * a la previsió hora a hora des del 04/12/2026. Sense, la capçalera diu "Model global" i per què.
   */
  activeRegionalModel?: RegionalModel | null;
  shiftedNow?: Date;
  /**
   * Interfície per pestanyes: al mòbil (< 768 px) la icona va al costat de la temperatura, no a sota, i el vent, la
   * humitat i la sensació van en una sola fila (vegeu WeatherStatsGrid), perquè la targeta càpiga a la pantalla. Si la
   * xifra és massa ampla (p. ex. "-12°" a 320 px), la icona baixa a sota. A partir de 768 px, la targeta de sempre.
   */
  compact?: boolean;
  /** Interfície per pestanyes: el Radar és a la barra de pestanyes, no es repeteix a la targeta. */
  hideRadarButton?: boolean;
}

// DOCTRINA RISC ZERO: Purificador de telemetria estricte.
const parseMetric = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  // Si rebem un array (error d'API), extraiem el primer element si existeix
  if (Array.isArray(value)) value = value[0];
  if (typeof value === 'number') return isNaN(value) ? null : value;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return isNaN(parsed) ? null : parsed;
  }
  return null;
};

// DOCTRINA RISC ZERO: Validador segur d'objectes (evita que un array o null passi per objecte)
const isSafeObject = (obj: unknown): obj is Record<string, unknown> => {
    return typeof obj === 'object' && obj !== null && !Array.isArray(obj);
};

export default function CurrentWeather(props: CurrentWeatherProps) {
  const fromRadar = typeof props.radarCode === 'number';
  const shownCode = fromRadar ? props.radarCode as number : props.effectiveCode;
  const weather = useCurrentWeatherLogic({
    data: props.data,
    unit: props.unit,
    lang: props.lang,
    shiftedNow: props.shiftedNow,
    effectiveCode: shownCode,
    effectiveCloudCover: props.effectiveCloudCover,
  });
  const isWide = useMinWidth('(min-width: 768px)');
  const iconBesideTemp = !!props.compact && !isWide;

  if (!weather) return null;

  // La intensitat que diu el radar és un marge («Pluja de moderada a forta»), com a l'avís: vegeu utils/radarReality.ts.
  const radarLabels = (TRANSLATIONS[props.lang] || TRANSLATIONS.ca).radarWmo as Record<number, string | undefined>;
  const weatherLabel = (fromRadar && radarLabels[props.radarCode as number]) || weather.visuals.weatherLabel as string;

  // OBTENCIÓ BLINDADA (Fix TypeScript: Declarem explícitament l'estructura Record per als fallbacks)
  const rawData: Record<string, unknown> = isSafeObject(props.data) ? props.data : {};
  const currentData: Record<string, unknown> = isSafeObject(rawData.current) ? rawData.current : {};
  const currentWeather: Record<string, unknown> = isSafeObject(rawData.current_weather) ? rawData.current_weather : {};
  const weatherMeta: Record<string, unknown> = isSafeObject(weather.meta) ? weather.meta : {};
  const weatherStats: Record<string, unknown> = isSafeObject(weather.stats) ? weather.stats : {};
  
  // Cerquem ratxes (Risc Zero: Fallback segur en cascada sense errors del compilador)
  const rawWindGusts = 
    currentData.wind_gusts_10m ?? 
    currentData.wind_gusts ??
    currentWeather.windgusts ?? 
    rawData.wind_gusts_10m;

  // Cerquem direcció del vent (Risc Zero: Fallback segur en cascada)
  const rawWindDir = 
    currentData.winddirection_10m ?? 
    currentData.wind_direction_10m ??
    currentWeather.winddirection ?? 
    rawData.wind_direction_10m ??
    rawData.winddirection_10m;

  // EXTRACCIÓ TÀCTICA DE TELEMETRIA: Alimentem la icona principal per al bloqueig tèrmic i de precipitació
  const currentTemp = parseMetric(weather.temps.main) ?? null;
  const currentWindSpeed = parseMetric(weather.stats.windSpeed) ?? 0;
  const currentPrecip = parseMetric(currentData.precipitation) ?? 0;

  // AVÍS D'AEROSOLS (pols/partícules del CAMS): només informa de la càrrega d'aerosols, no de la visibilitat.
  const tr = (TRANSLATIONS[props.lang] || TRANSLATIONS['ca']) as unknown as TranslationMap;
  const uiText = TRANSLATIONS[props.lang] || TRANSLATIONS.ca;
  // El país, en l'idioma de l'app: el nom desat és el de l'idioma en què es va buscar el lloc (vegeu utils/countryName.ts).
  const localizedCountry = localizeCountryName(weather.meta.country as string | undefined, props.lang);
  // Posició rebuda (enllaç origen=gps): coordenades del punt i com arribar-hi amb Google Maps.
  const shared = props.sharedPlace?.origin === 'sharedPosition' ? props.sharedPlace : null;
  const sharedPosition: SharedPositionInfo | null = shared ? {
    label: uiText.share.sharedPosition,
    coords: formatCoordsText(shared.latitude, shared.longitude),
    mapsUrl: googleMapsLink(shared.latitude, shared.longitude),
    directionsUrl: googleMapsDirectionsLink(shared.latitude, shared.longitude),
    openLabel: uiText.share.openInMaps,
    directionsLabel: uiText.share.directions
  } : null;
  // Fins al 04/12/2026 la targeta tenia un botó «Hora a hora · AROME HD · 1,5 km ›», que obria el mateix que el botó del
  // peu de l'evolució horària: era repetit i, des que aquell és el botó dels detalls grans (DetailButton), també es veia
  // diferent. El nom del model és a aquell botó: la capçalera no en repeteix el distintiu (auditoria d'UX del 16/11, B7).
  const regionalModelElsewhere = Boolean(props.activeRegionalModel);
  const dustAdvisory = resolveDustAdvisory(props.aqiData?.current, parseMetric(weather.stats.humidity), currentPrecip);
  const advisoryText = dustAdvisory.kind === 'dust' ? tr.alertDust : dustAdvisory.kind === 'particles' ? tr.alertParticles : undefined;
  const advisoryLabel = dustAdvisory.kind === 'dust' ? tr.dustLabel : dustAdvisory.kind === 'particles' ? tr.particlesLabel : null;
  const advisoryValue = dustAdvisory.kind === 'dust'
    ? `${Math.round(dustAdvisory.dust ?? 0)} µg/m³`
    : dustAdvisory.kind === 'particles'
      ? `PM10 ${Math.round(dustAdvisory.pm10 ?? 0)} µg/m³`
      : undefined;

  // La icona del temps (i, a sobre, l'avís de pols). Compacta: més petita, per anar al costat de la temperatura.
  const renderWeatherIcon = (compact: boolean) => (
    <div className="drop-shadow-[0_0_30px_rgba(99,102,241,0.4)] md:drop-shadow-[0_0_40px_rgba(99,102,241,0.3)] transition-transform duration-700 hover:scale-105 relative z-20">
      {getWeatherIcon(
        shownCode,
        compact ? 'w-24 h-24 sm:w-28 sm:h-28' : 'w-40 h-40 sm:w-48 sm:h-48 md:w-56 md:h-56',
        Boolean(weather.meta.isDay),
        0, // probabilitat de pluja (visualment 0 aquí ja que la principal mana sobre el precipAmt)
        currentWindSpeed,
        currentTemp,
        currentPrecip, // Passem el volum real de pluja per a la sincronització de telemetria
        props.effectiveCloudCover
      )}
      {dustAdvisory.kind && (
        <span role="img" aria-label={advisoryLabel ? `${advisoryLabel} · ${advisoryValue}` : undefined} title={advisoryText} className={compact
          ? 'absolute -bottom-1 -right-1 z-30 flex items-center justify-center w-8 h-8 rounded-full bg-black/60 border border-amber-400/40 shadow-[0_0_14px_rgba(251,191,36,0.35)]'
          : 'absolute bottom-1 right-1 md:bottom-2 md:right-2 z-30 flex items-center justify-center w-10 h-10 md:w-12 md:h-12 rounded-full bg-black/60 border border-amber-400/40 shadow-[0_0_14px_rgba(251,191,36,0.35)]'}>
          <Haze className={compact ? 'w-5 h-5 text-amber-300' : 'w-6 h-6 md:w-7 md:h-7 text-amber-300'} aria-hidden="true" />
        </span>
      )}
    </div>
  );

  const temperatureDisplay = (
    <MainTemperatureDisplay
      temp={parseMetric(weather.temps.main)}
      max={parseMetric(weather.temps.max)}
      min={parseMetric(weather.temps.min)}
      weatherLabel={weatherLabel}
      labelSource={fromRadar ? { text: uiText.radarSourceMark, title: uiText.radarSourceHint } : null}
      statusColor={weather.visuals.statusColor as string}
      advisoryLabel={advisoryLabel}
      advisoryValue={advisoryValue}
      advisoryTitle={advisoryText}
      aside={iconBesideTemp ? renderWeatherIcon(true) : undefined}
    />
  );

  // SPATIAL UI BASE AMB MATRIU DE FONS (Optimitzat per baix consum)

  return (
    <div className="w-full relative group perspective-[1000px]">
      {/* 
        SPATIAL UI / MOBILE-FIRST:
        Reduïm el padding en mòbil (p-4 sm:p-6) per alliberar espai.
        Mantenim `transform-gpu` però desactivem les transicions constants a mòbil per estalviar bateria.
      */}
      <div className="w-full flex flex-col md:flex-row items-stretch justify-between p-4 sm:p-6 md:p-10 bg-gradient-to-br from-[#060913]/95 to-black/95 rounded-[2rem] md:rounded-[3rem] border border-white/5 relative overflow-hidden shadow-[0_10px_30px_rgba(0,0,0,0.6)] md:shadow-[0_20px_50px_rgba(0,0,0,0.5)] gap-6 md:gap-8 ring-1 ring-white/5 transform-gpu transition-colors duration-700 preserve-3d">
        
        {/* Matriu Tàctica de Fons */}
        <div className={MATRIX_BG}></div>


        {/* 
          SPATIAL UI / ESTALVI D'ENERGIA: 
          Els blurs extrems i les mescles de color es restringeixen a escriptori ('md:block').
          En mòbil, fem servir un gradient sòlid molt suau per obtenir l'ambientació sense ofegar la GPU. 
        */}
        <div className="hidden md:block absolute top-0 right-0 w-[400px] h-[400px] bg-indigo-500/15 rounded-full blur-[80px] -mr-20 -mt-20 pointer-events-none mix-blend-screen z-0 transition-opacity duration-1000"></div>
        <div className="hidden md:block absolute bottom-0 left-0 w-[300px] h-[300px] bg-cyan-500/5 rounded-full blur-[60px] -ml-20 -mb-20 pointer-events-none mix-blend-screen z-0"></div>
        <div className="md:hidden absolute inset-0 bg-gradient-to-tr from-cyan-500/5 via-transparent to-indigo-500/5 pointer-events-none z-0"></div>

        {/* LEFT COLUMN: Context & Temp */}
        <div className="flex-1 min-w-0 flex flex-col justify-between z-10 relative md:[transform:translateZ(10px)]">
          <CurrentWeatherHeader
            locationName={weather.meta.locationName as string | undefined}
            country={localizedCountry}
            time={weather.meta.time as string}
            date={weather.meta.date as string}
            modelLabel={weather.meta.regionalModelLabel as string | null}
            elevation={parseMetric(rawData.elevation) ?? parseMetric(weatherMeta.elevation)}
            sharedPosition={sharedPosition}
            altitudeLabel={uiText.altitude}
            reserveActionsSpace
            globalModelLabel={uiText.globalModelBadge}
            globalModelHint={uiText.globalModelHint}
            regionalBadgeElsewhere={regionalModelElsewhere}
          />

          <div className="mt-4 md:mt-0">
            {/* Targeta compacta (mòbil): la icona a la dreta de la xifra (no de l'etiqueta), a la seva alçada. */}
            {temperatureDisplay}
          </div>
        </div>

        {/* Les accions del lloc (desar-lo i compartir-lo), juntes a la cantonada de dalt a la dreta: al mòbil, a l'alçada
            de les insígnies (que els deixen lloc); a 768 px o més, a la cantonada de la columna de la dreta. Abans
            Compartir era al final de la columna esquerra (al PC, al mig de la targeta) i l'estrella al peu, al costat
            de «Hora a hora». */}
        <PlaceActions
          className="absolute z-30 top-4 right-4 sm:top-6 sm:right-6 md:top-10 md:right-10"
          groupLabel={uiText.placeActions}
          isFavorite={props.isFavorite}
          onToggleFavorite={props.onToggleFavorite}
          favoriteLabels={{ add: uiText.addFavorite, remove: uiText.removeFavorite }}
          onShare={props.onShare}
          shareLabel={uiText.share.button}
        />

        {/* RIGHT COLUMN: Icon, Grid & Actions */}
        <div className="w-full md:w-[320px] flex flex-col gap-4 z-10 shrink-0 mt-0 relative md:[transform:translateZ(20px)]">
          
          {/* Weather Icon Block (Amb Telemetria Connectada). A la targeta compacta, al costat de la temperatura. */}
          {!iconBesideTemp && (
            <div className="flex-1 flex items-center justify-center min-h-[160px] sm:min-h-[180px] md:min-h-[220px] relative -mt-4 md:mt-0">
              {renderWeatherIcon(false)}
            </div>
          )}

          <WeatherStatsGrid
            windSpeed={parseMetric(weather.stats.windSpeed)}
            windGusts={parseMetric(weatherStats.windGusts) ?? parseMetric(rawWindGusts)}
            windDirection={parseMetric(weatherStats.windDirection) ?? parseMetric(rawWindDir)}
            humidity={parseMetric(weather.stats.humidity)}
            apparentTemp={parseMetric(weather.temps.apparent)}
            lang={props.lang}
            compact={iconBesideTemp}
          />

          {/* Radar, només sense pestanyes (amb pestanyes és a la barra). L'estrella va amb Compartir, a dalt (PlaceActions). */}
          {!props.hideRadarButton && (
            <div className="mt-2 md:mt-0">
              <WeatherActionButtons onShowRadar={props.onShowRadar} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}