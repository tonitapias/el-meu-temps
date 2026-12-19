// src/components/Header.tsx
import React, { useState, useEffect, useRef } from 'react';
import { Search, MapPin, Loader2, X, Star, Navigation, CornerDownLeft, House, Settings, History } from 'lucide-react';
import { usePreferences, LocationData } from '../hooks/usePreferences';
import { reverseGeocode, GeoSearchResult } from '../services/geocodingService';
import { useCitySearch } from '../hooks/useCitySearch';
import { useAppContext } from '../context/AppContext';
import { useGeoLocation } from '../context/GeoLocationContext';
import { Language, TranslationType } from '../translations';
import { isSamePlace } from '../utils/geoDistance';
import { localizeCountryName } from '../utils/countryName';

// DOCTRINA RISC ZERO: Interfície estricta per blindar totes les cadenes del Header
interface HeaderTranslations {
  searchPlaceholder: string;
  detectedLocation: string;
  currentLocation: string;
  geoNotSupported: string;
  geoError: string;
  favorites: string;
  recents: string;
  results: string;
  locationTitle: string;
  useCurrentLocation: string;
  clearSearch: string;
}

// MATRIU DE TRADUCCIÓ NATIVA (Garanteix paritat 100% en ca, es, fr, en)
const DEFAULT_HEADER_TRANSLATIONS: Record<Language, HeaderTranslations> = {
  ca: {
    searchPlaceholder: "CERCAR CIUTAT...",
    detectedLocation: "Ubicació detectada",
    currentLocation: "Ubicació actual",
    geoNotSupported: "El teu navegador no suporta la geolocalització.",
    geoError: "No s'ha pogut obtenir la ubicació precisa. Comprova el GPS o la connexió.",
    favorites: "FAVORITS",
    recents: "RECENTS",
    results: "RESULTATS",
    locationTitle: "Localització",
    useCurrentLocation: "Utilitzar la meva ubicació actual",
    clearSearch: "Esborrar cerca"
  },
  es: {
    searchPlaceholder: "BUSCAR CIUDAD...",
    detectedLocation: "Ubicación detectada",
    currentLocation: "Ubicación actual",
    geoNotSupported: "Tu navegador no soporta la geolocalización.",
    geoError: "No se ha podido obtener la ubicación precisa. Comprueba el GPS o la conexión.",
    favorites: "FAVORITOS",
    recents: "RECIENTES",
    results: "RESULTADOS",
    locationTitle: "Localización",
    useCurrentLocation: "Usar mi ubicación actual",
    clearSearch: "Borrar búsqueda"
  },
  fr: {
    searchPlaceholder: "RECHERCHER VILLE...",
    detectedLocation: "Emplacement détecté",
    currentLocation: "Emplacement actuel",
    geoNotSupported: "Votre navigateur ne supporte pas la géolocalisation.",
    geoError: "Impossible d'obtenir une position précise. Vérifiez le GPS ou la connexion.",
    favorites: "FAVORIS",
    recents: "RÉCENTS",
    results: "RÉSULTATS",
    locationTitle: "Localisation",
    useCurrentLocation: "Utiliser ma position actuelle",
    clearSearch: "Effacer la recherche"
  },
  en: {
    searchPlaceholder: "SEARCH CITY...",
    detectedLocation: "Detected location",
    currentLocation: "Current location",
    geoNotSupported: "Your browser does not support geolocation.",
    geoError: "Could not obtain precise location. Check GPS or connection.",
    favorites: "FAVORITES",
    recents: "RECENT",
    results: "RESULTS",
    locationTitle: "Location",
    useCurrentLocation: "Use my current location",
    clearSearch: "Clear search"
  }
};

interface HeaderProps {
  lang?: Language;
  t?: Partial<TranslationType>; 
}

export default function Header({ lang: propLang, t: propT }: HeaderProps = {}) {
  // 1. CONNEXIÓ AL CONTEXT GESTOR D'ESTAT (Font Única de Veritat)
  const { actions, state, flags, t: contextT } = useAppContext();
  
  const onSearch = actions.fetchWeatherByCoords;
  const { getCoordinates } = useGeoLocation();
  const loading = state.loading;

  // Risc Zero: Prioritzem l'idioma i traduccions del context. Ignorem props exteriors desactualitzades.
  const activeLang: Language = (flags.lang as Language) || propLang || 'ca';
  const activeT = contextT || propT || {};

  // Risc Zero: Obtenim favorits del context o fem fallback segur a usePreferences si el tipatge d'AppContext encara no s'ha actualitzat.
  const stateRecord = (state && typeof state === 'object') ? (state as Record<string, unknown>) : {};
  const contextFavorites = Array.isArray(stateRecord.favorites) ? (stateRecord.favorites as LocationData[]) : undefined;
  const { favorites: hookFavorites } = usePreferences();
  const favorites: LocationData[] = contextFavorites ?? hookFavorites ?? [];
  // Els darrers llocs triats al cercador (auditoria d'UX, segona volta, B8). Sense context (proves antigues), cap.
  const recents: LocationData[] = Array.isArray(stateRecord.recents) ? (stateRecord.recents as LocationData[]) : [];
  const addRecent = (actions as { addRecent?: (place: LocationData) => void }).addRecent;

  // Cerca compartida amb la benvinguda (espera, sanejament i "últim guanyador").
  const { query, setQuery, suggestions, isSearching, selectedIndex, setSelectedIndex } = useCitySearch(activeLang);
  const [isFocused, setIsFocused] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Amb el botó Inici la capçalera desapareix: un GPS que respon després no ha de tornar a obrir el tauler.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // El mode depuració (5 tocs) era a la marca; ara la marca del mòbil és el botó Inici i els 5 tocs són a la versió del
  // peu (vegeu Footer).

  // ============================================================================
  // DOCTRINA RISC ZERO: FUSIÓ DE DICCIONARI BLINDADA
  // Garantim que safeLang sigui un dels 4 idiomes suportats per evitar indexacions indefinides.
  // ============================================================================
  const safeLang: Language = (['ca', 'es', 'fr', 'en'] as const).includes(activeLang) ? activeLang : 'ca';
  const defaultDict = DEFAULT_HEADER_TRANSLATIONS[safeLang];

  const tRecord = (activeT && typeof activeT === 'object') ? (activeT as Record<string, unknown>) : {};
  const tHeader = (tRecord.header && typeof tRecord.header === 'object') 
    ? (tRecord.header as Partial<HeaderTranslations>) 
    : {};

  // FUSIONEM: El diccionari per defecte protegeix, tHeader sobreescriu si existeix via context
  const dict: HeaderTranslations = {
    ...defaultDict,
    ...tHeader
  };

  const showFavorites = query.length === 0 && favorites.length > 0;
  // Amb la cerca buida, sota els favorits, els recents que no ho són (un favorit ja hi surt a dalt).
  const shownRecents = query.length === 0 ? recents.filter(r => !favorites.some(f => isSamePlace(f, r))) : [];
  const showRecents = shownRecents.length > 0;
  const showSuggestionsList = query.length >= 3;
  // Les fletxes recorren favorits i recents seguits: l'índex dels recents comença on acaben els favorits.
  const favoritesCount = showFavorites ? favorites.length : 0;
  const activeList: (GeoSearchResult | LocationData)[] = showSuggestionsList
    ? suggestions
    : [...(showFavorites ? favorites : []), ...shownRecents];

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsFocused(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);


  // --- LÒGICA DE GEOLOCALITZACIÓ ---
  // Delega la localització GPS a GeoLocationContext (retries alta/baixa precisió +
  // Sentry ja inclosos) i la geocodificació inversa a geocodingService, en lloc de
  // mantenir-ne una còpia pròpia sense timeout.
  const handleLocationClick = async () => {
    if (isLocating || loading) return;
    setIsLocating(true);

    try {
      const { lat, lon } = await getCoordinates();
      const { city, country } = await reverseGeocode(lat, lon, safeLang);
      if (!mountedRef.current) return;
      // 'gps': és la posició de l'usuari, no un lloc consultat (vegeu PlaceOrigin).
      onSearch(lat, lon, city, country, 'gps');
    } catch (err) {
      if (mountedRef.current) reportGeoError(err);
    } finally {
      if (mountedRef.current) setIsLocating(false);
    }
  };

  const reportGeoError = (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);

      if (message === 'PERMISSION_DENIED') return; // Denegació explícita: no cal molestar amb un alert
      if (message === 'GEOLOCATION_NOT_SUPPORTED') {
          alert(dict.geoNotSupported);
          return;
      }

      console.error("❌ Error Geolocalització:", message);
      alert(dict.geoError);
  };

  // `remember`: el lloc passa a ser el primer dels recents. Els favorits no hi entren (ja tenen la seva llista).
  const processSelection = (lat: number, lon: number, name: string, country?: string, admin1?: string, remember = true) => {
    setQuery('');
    onSearch(lat, lon, name, country);
    if (remember) addRecent?.({ name, latitude: lat, longitude: lon, country, admin1 });
    setIsFocused(false);
    setSelectedIndex(-1);
  };

  const selectSaved = (place: LocationData, remember: boolean) => {
      if (typeof place.latitude === 'number' && typeof place.longitude === 'number' && !isNaN(place.latitude) && !isNaN(place.longitude)) {
          processSelection(place.latitude, place.longitude, place.name, place.country, place.admin1, remember);
      } else {
          console.warn("Lloc desat sense coordenades vàlides");
      }
  };
  const handleSelectFavorite = (fav: LocationData) => selectSaved(fav, false);
  const handleSelectRecent = (recent: LocationData) => selectSaved(recent, true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIndex >= 0 && activeList[selectedIndex]) {
        const item = activeList[selectedIndex];
        if (showSuggestionsList) {
             const geo = item as GeoSearchResult;
             processSelection(geo.latitude, geo.longitude, geo.name, geo.country, geo.admin1);
        } else if (selectedIndex < favoritesCount) {
             handleSelectFavorite(item as LocationData);
        } else {
             handleSelectRecent(item as LocationData);
        }
    } else if (suggestions.length > 0 && suggestions[0]) {
        const topHit = suggestions[0];
        processSelection(topHit.latitude, topHit.longitude, topHit.name, topHit.country, topHit.admin1);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
      if (!isFocused || activeList.length === 0) return;
      if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex(prev => (prev + 1) % activeList.length);
      } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex(prev => (prev - 1 + activeList.length) % activeList.length);
      } else if (e.key === 'Escape') {
          setIsFocused(false);
          setSelectedIndex(-1);
      }
  };


  return (
    // Una sola franja a totes les amplades. Mòbil: el logotip (que fa d'Inici), el cercador i l'engranatge; abans eren
    // dues files (marca i engranatge, Inici i cercador) que, amb l'aire de sota, s'enduien 164 px i deixaven «Hora a
    // hora» sota la barra de pestanyes. PC (768 px o més): la marca, Inici amb el seu nom, el cercador i l'engranatge.
    <header className="w-full flex flex-nowrap items-center justify-between gap-2 md:gap-x-4 z-50 relative">

      {/* CSS INTERN PEL GLASSMORPHISM AVANÇAT */}
      <style>{`
        /* Sense backdrop-filter: sobre el fons fosc no es veia i en mòbils modestos costava a cada fotograma. */
        .header-glass {
          background: linear-gradient(135deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0.01) 100%);
        }
      `}</style>

      {/* MARCA (només PC): el logotip en la seva insígnia i el nom. Al mòbil el logotip és el botó Inici. */}
      <div className="hidden md:flex items-center gap-3 opacity-90 select-none shrink-0 relative z-10">
          <div className="relative p-2 rounded-2xl bg-gradient-to-br from-white/10 to-transparent border border-white/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2),_0_4px_10px_rgba(0,0,0,0.5)]">
             <img
                src={`${import.meta.env.BASE_URL}maskable-icon.png`}
                alt="Logo MeteoToni AI"
                className="w-8 h-8 relative z-10 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]"
                onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                }}
             />
          </div>
          <span className="text-xs font-black tracking-[0.3em] text-slate-300 drop-shadow-md">METEOTONI AI</span>
      </div>

      {/* BOTÓ INICI + BARRA DE CERCA. Màxim = el del cercador (max-w-2xl) + el botó i l'espai (3.25rem). */}
      <div className="flex-1 min-w-0 md:max-w-[45.25rem] md:ml-auto flex items-stretch gap-2">
      {/* Inici. Mòbil: el logotip, sense caixa (torna a la benvinguda, com la marca de qualsevol lloc). PC: la casa i el
          nom, amb la caixa de sempre. El nom accessible és el mateix a totes les amplades. */}
      <button
        type="button"
        onClick={actions.goHome}
        className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center gap-2 rounded-2xl text-slate-300 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 md:px-3 md:border md:border-white/10 md:bg-gradient-to-br md:from-white/[0.05] md:to-white/[0.01] md:shadow-lg md:hover:border-sky-400/40 md:hover:bg-black/50 md:hover:text-sky-300"
        title={contextT.home.aria}
        aria-label={contextT.home.aria}
      >
          <img
              src={`${import.meta.env.BASE_URL}maskable-icon.png`}
              alt=""
              aria-hidden="true"
              className="md:hidden w-[34px] h-[34px] rounded-[10px] ring-1 ring-white/15 shadow-[0_2px_8px_rgba(0,0,0,0.7)]"
          />
          <House aria-hidden="true" className="hidden md:block w-5 h-5" />
          <span className="hidden md:inline text-sm font-mono font-bold uppercase tracking-wider">{contextT.home.button}</span>
      </button>

      {/* BARRA DE CERCA (Spatial UI) */}
      <div ref={wrapperRef} className="flex-1 min-w-0 max-w-2xl relative">
          <form 
            onSubmit={handleSubmit}
            className={`
                flex items-center gap-2 
                header-glass border transition-all duration-500 rounded-2xl p-1.5 sm:p-2 relative z-20
                ${isFocused 
                    ? 'bg-black/60 border-sky-400/50 shadow-[0_0_25px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/20' 
                    : 'bg-black/40 border-white/10 hover:border-white/20 hover:bg-black/50 shadow-lg'
                }
            `}
          >
            <div className="pl-3 text-slate-400">
                {loading || isSearching ? (
                    <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin text-sky-400" />
                ) : (
                    <Search className={`w-4 h-4 sm:w-5 sm:h-5 transition-colors ${isFocused ? 'text-sky-400' : 'text-slate-400'}`} />
                )}
            </div>

            <input
              type="text"
              value={query}
              onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(-1); 
              }}
              onFocus={() => setIsFocused(true)}
              onKeyDown={handleKeyDown}
              placeholder={dict.searchPlaceholder}
              // Nom accessible: abans només tenia el placeholder (auditoria d'UX del 16/11/2026, B8).
              aria-label={dict.searchPlaceholder.replace(/[.…]+$/, '')}
              className="flex-1 bg-transparent border-none outline-none text-xs sm:text-sm font-mono font-bold text-white placeholder:text-slate-500 h-9 px-2 uppercase tracking-wider w-full min-w-0 text-ellipsis"
              disabled={loading}
              autoComplete="off"
            />

            {query && !loading && (
                <button
                    type="button"
                    onClick={() => { setQuery(''); setSelectedIndex(-1); }}
                    className="p-2 hover:bg-white/10 rounded-xl text-slate-400 hover:text-white transition-colors cursor-pointer"
                    aria-label={dict.clearSearch}
                >
                    <X className="w-4 h-4" />
                </button>
            )}

            <div className="w-px h-6 bg-white/10 mx-1"></div>

            <button
              type="button"
              onClick={handleLocationClick}
              disabled={loading || isLocating}
              // Sense caixa en repòs (abans era una caixa dins de la caixa del cercador): només en passar-hi per sobre i
              // mentre busca la posició.
              className={`p-2.5 sm:p-3 rounded-xl border transition-all duration-300 group relative overflow-hidden cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60
                ${isLocating
                    ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 shadow-[0_0_15px_rgba(245,158,11,0.2)]'
                    : 'bg-transparent border-transparent hover:bg-sky-500/20 text-slate-400 hover:text-sky-400 hover:border-sky-500/40 hover:shadow-[0_0_15px_rgba(56,189,248,0.2)]'
                }
              `}
              title={dict.locationTitle}
              aria-label={dict.useCurrentLocation}
            >
                {isLocating ? (
                    <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin drop-shadow-md" />
                ) : (
                    <MapPin className="w-4 h-4 sm:w-5 sm:h-5 group-hover:scale-110 transition-transform drop-shadow-md" />
                )}
            </button>
          </form>

          {/* DESPLEGABLE DE RESULTATS I FAVORITS */}
          {/* Fons opac i sense header-glass: el seu `background` anul·lava el color i, sense blur, el tauler es llegia a través. */}
          {isFocused && (showFavorites || showRecents || (showSuggestionsList && suggestions.length > 0)) && (
            <div className="absolute top-full left-0 w-full mt-2 bg-[#020617] border border-sky-500/20 rounded-2xl shadow-[0_15px_40px_rgba(0,0,0,0.8)] overflow-hidden duration-300 z-10">
                {showFavorites && (
                    <div className="py-2">
                        <div className="px-4 py-2 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] flex items-center gap-2 border-b border-white/5 bg-black/40">
                            <Star className="w-3.5 h-3.5 text-amber-400" /> {dict.favorites}
                        </div>
                        {favorites.map((fav, idx) => (
                            <button
                                key={`${fav.name}_${fav.latitude}_${fav.longitude}`}
                                onClick={() => handleSelectFavorite(fav)}
                                onMouseEnter={() => setSelectedIndex(idx)}
                                className={`w-full px-4 py-3 sm:py-4 flex items-center justify-between transition-all duration-200 group text-left cursor-pointer border-l-2 ${selectedIndex === idx ? 'bg-sky-950/40 border-sky-400' : 'hover:bg-white/5 border-transparent'}`}
                            >
                                <span className={`text-sm font-bold transition-colors ${selectedIndex === idx ? 'text-sky-200' : 'text-slate-300 group-hover:text-white'}`}>{fav.name}</span>
                                <div className="flex items-center gap-3">
                                    {selectedIndex === idx && <CornerDownLeft className="w-4 h-4 text-sky-400" />}
                                    <Star className="w-4 h-4 text-amber-400 fill-amber-400/50 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]" />
                                </div>
                            </button>
                        ))}
                    </div>
                )}
                {showRecents && (
                    <div className="py-2" data-testid="search-recents">
                        <div className="px-4 py-2 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] flex items-center gap-2 border-b border-white/5 bg-black/40">
                            <History className="w-3.5 h-3.5 text-sky-400" /> {dict.recents}
                        </div>
                        {shownRecents.map((recent, i) => {
                            const idx = favoritesCount + i;
                            const where = [recent.admin1, localizeCountryName(recent.country, safeLang)].filter(Boolean).join(', ');
                            return (
                                <button
                                    key={`recent_${recent.name}_${recent.latitude}_${recent.longitude}`}
                                    onClick={() => handleSelectRecent(recent)}
                                    onMouseEnter={() => setSelectedIndex(idx)}
                                    className={`w-full px-4 py-3 sm:py-4 flex items-center gap-3 transition-all duration-200 group text-left cursor-pointer border-l-2 ${selectedIndex === idx ? 'bg-sky-950/40 border-sky-400' : 'hover:bg-white/5 border-transparent'}`}
                                >
                                    <div className="flex-1 min-w-0">
                                        <div className={`text-sm font-bold truncate transition-colors ${selectedIndex === idx ? 'text-sky-200' : 'text-slate-300 group-hover:text-white'}`}>{recent.name}</div>
                                        {where && <div className="text-[10px] sm:text-xs text-slate-400 font-mono mt-0.5 truncate">{where}</div>}
                                    </div>
                                    {selectedIndex === idx && <CornerDownLeft className="w-4 h-4 text-sky-400" />}
                                </button>
                            );
                        })}
                    </div>
                )}
                {showSuggestionsList && (
                    <div className="py-2">
                         <div className="px-4 py-2 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] flex items-center gap-2 border-b border-white/5 bg-black/40">
                            <Navigation className="w-3.5 h-3.5 text-sky-400" /> {dict.results}
                        </div>
                        {suggestions.map((geo, idx) => (
                            <button
                                key={geo.id}
                                onClick={() => processSelection(geo.latitude, geo.longitude, geo.name, geo.country, geo.admin1)}
                                onMouseEnter={() => setSelectedIndex(idx)}
                                className={`w-full px-4 py-3 sm:py-4 flex items-center gap-3 transition-all duration-200 group text-left border-l-2 cursor-pointer ${selectedIndex === idx ? 'bg-sky-950/40 border-sky-400' : 'hover:bg-white/5 border-transparent'}`}
                            >
                                <div className="flex-1">
                                    <div className={`text-sm sm:text-base font-bold transition-colors ${selectedIndex === idx ? 'text-sky-200' : 'text-white'}`}>{geo.name}</div>
                                    <div className="text-[10px] sm:text-xs text-slate-400 font-mono mt-0.5">
                                        {geo.admin1 ? `${geo.admin1}, ` : ''}{geo.country}
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    {selectedIndex === idx && <CornerDownLeft className="w-4 h-4 text-sky-400 hidden sm:block" />}
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </div>
          )}
      </div>
      </div>

      {/* CONFIGURACIÓ (auditoria d'UX del 16/11/2026, B11): idioma, «Com funciona» i buidar la memòria cau. Després del
          cercador, a totes les amplades. */}
      <button
        type="button"
        onClick={() => actions.setShowSettings(true)}
        className="header-glass shrink-0 md:self-stretch min-w-[44px] min-h-[44px] px-3 md:px-5 flex items-center justify-center rounded-2xl border border-white/10 bg-black/40 text-slate-300 shadow-lg transition-colors hover:border-sky-400/40 hover:bg-black/50 hover:text-sky-300 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
        title={contextT.settings.open}
        aria-label={contextT.settings.open}
        aria-haspopup="dialog"
      >
          <Settings aria-hidden="true" className="w-4 h-4 sm:w-5 sm:h-5" />
      </button>
    </header>
  );
}