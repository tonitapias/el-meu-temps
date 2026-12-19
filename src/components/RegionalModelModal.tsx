import { useEffect, useMemo, useRef, useCallback } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useRegionalModel } from '../hooks/useRegionalModel';
import { X, Wind, Droplets, Snowflake, Activity, Zap, AlertOctagon, ShieldCheck, Mountain, ArrowUp } from 'lucide-react';
import { getWeatherIcon } from './WeatherIcons';
import { Language } from '../translations';
import { formatDecimal } from '../utils/formatters';
import { precipKind, SNOW_CM_PER_MM } from '../utils/precipKind';
import { snowfallCmForHour } from '../utils/engineSnowfall';

// Pluja en mm, neu en cm: el model regional no publica la neu, així que es fa com a la resta de l'app (engineSnowfall.ts):
// les hores amb codi de neu passen els seus mm a cm (aiguaneu, la meitat).
const snowCmOf = (row: { code: number; precip: number }): number =>
  snowfallCmForHour(row.code, row.precip > 0 ? row.precip : 0) ?? 0;
import { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import { MATRIX_BG } from './widgets/widgetStyles';
import type { RegionalModel } from '../constants/regionalModels';
import { buildRegionalHourlyRows } from '../utils/regionalHourlyRows';
// Les fletxes de vent apunten cap on va, com totes les de l'app (utils/windDial.ts).
import { windArrowRotation } from '../utils/windDial';
import { FREEZING_BELOW_SEA_LEVEL, getSnowLevelText } from '../utils/snowLevelText';

interface RegionalModelModalProps {
  lat: number;
  lon: number;
  model: RegionalModel;
  onClose: () => void;
  lang?: Language;
  /**
   * Dades combinades de l'app. Amb elles, la icona i la cota 0 °C de cada fila es
   * calculen sobre la mateixa sèrie que Forecast24h i DayDetailModal (vegeu
   * utils/hourlyWeatherCode.ts) — el model regional no publica tots els camps
   * (AROME HD no porta weather_code, visibility ni freezing_level_height).
   */
  weatherData?: ExtendedWeatherData | null;
}

// DOCTRINA RISC ZERO: Diccionari tàctic intern segur
const modalTranslations: Record<string, Record<string, string>> = {
  ca: {
    highRes: "Hora a hora",
    grid: "Malla de {km} km",
    elev: "ELEV",
    decoding: "Descodificant Model...",
    signalLost: "Senyal Perduda",
    closeConsole: "Tancar Consola",
    precip: "Precipitació",
    maxGust: "Ratxa Màxima",
    minIso: "Iso 0 Mín.",
    cape: "Inestabilitat",
    noData: "Matriu Sense Dades",
    today: "Avui",
    tomorrow: "Demà",
    storm: "Tempesta",
    iso0: "Iso 0",
    isoShort: "Iso"
  },
  es: {
    highRes: "Hora a hora",
    grid: "Malla de {km} km",
    elev: "ELEV",
    decoding: "Decodificando Modelo...",
    signalLost: "Señal Perdida",
    closeConsole: "Cerrar Consola",
    precip: "Precipitación",
    maxGust: "Racha Máxima",
    minIso: "Iso 0 Mín.",
    cape: "Inestabilidad",
    noData: "Matriz Sin Datos",
    today: "Hoy",
    tomorrow: "Mañana",
    storm: "Tormenta",
    iso0: "Iso 0",
    isoShort: "Iso"
  },
  en: {
    highRes: "Hour by hour",
    grid: "{km} km grid",
    elev: "ELEV",
    decoding: "Decoding Model...",
    signalLost: "Signal Lost",
    closeConsole: "Close Console",
    precip: "Precipitation",
    maxGust: "Max Gust",
    minIso: "Min Frz Lvl",
    cape: "Instability",
    noData: "No Data Matrix",
    today: "Today",
    tomorrow: "Tomorrow",
    storm: "Storm",
    iso0: "Frz Lvl",
    isoShort: "Frz"
  },
  fr: {
    highRes: "Heure par heure",
    grid: "Maille de {km} km",
    elev: "ELEV",
    decoding: "Décodage Modèle...",
    signalLost: "Signal Perdu",
    closeConsole: "Fermer Console",
    precip: "Précipitations",
    maxGust: "Rafale Max",
    minIso: "Iso 0 Min",
    cape: "Instabilité",
    noData: "Matrice Sans Données",
    today: "Aujourd'hui",
    tomorrow: "Demain",
    storm: "Orage",
    iso0: "Iso 0",
    isoShort: "Iso"
  }
};

const localeMap: Record<string, string> = {
  ca: 'ca-ES',
  es: 'es-ES',
  en: 'en-US',
  fr: 'fr-FR'
};

export default function RegionalModelModal({ lat, lon, model, onClose, lang = 'ca', weatherData }: RegionalModelModalProps) {
  const { regionalData, loading, error, fetchRegionalModel, clearRegionalModel } = useRegionalModel();
  const listRef = useRef<HTMLDivElement>(null);
  // Focus dins el diàleg i Tab que hi dona la volta, com «Com funciona» (auditoria d'UX del 16/11/2026, M7).
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(true, dialogRef);

  // [FIX PRECISIÓ] "Avui"/"Demà" i el tall d'hores passades han de calcular-se
  // amb l'hora local de la ubicació consultada, no la del dispositiu de qui mira
  // la pantalla (que pot ser a un altre fus horari).
  const utcOffsetSeconds = typeof regionalData?.utc_offset_seconds === 'number' ? regionalData.utc_offset_seconds : 0;

  // Garantim un fallback segur si s'introdueix un idioma no mapejat (Risc Zero)
  const safeLang = modalTranslations[lang] ? lang : 'ca';
  const t = modalTranslations[safeLang];
  const dateLocale = localeMap[safeLang] || 'ca-ES';

  // DOCTRINA RISC ZERO: Blindem la referència del tancament per evitar el parany del useEffect
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const handleTacticalClose = useCallback(() => {
    onCloseRef.current();
  }, []);

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  // L'historial del navegador (botó "enrere") ja el gestiona useModalHistory,
  // registrat des de useViewState.ts — aquí només cal l'atall de teclat Escape.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleTacticalClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleTacticalClose]);

  useEffect(() => {
    if (typeof lat === 'number' && typeof lon === 'number' && !isNaN(lat) && !isNaN(lon)) {
        fetchRegionalModel(lat, lon, model);
    }
    return () => clearRegionalModel();
  }, [lat, lon, model, fetchRegionalModel, clearRegionalModel]);

  // Les files (i, sobretot, la icona de cada hora) es calculen a
  // utils/regionalHourlyRows.ts sobre la mateixa font que la resta de l'app.
  const hourlyRows = useMemo(() => buildRegionalHourlyRows({
    hourly: regionalData?.hourly as Record<string, unknown> | undefined,
    elevation: (typeof regionalData?.elevation === 'number' && !isNaN(regionalData.elevation)) ? regionalData.elevation : 0,
    utcOffsetSeconds,
    latitude: lat,
    baseData: weatherData
  }), [regionalData, utcOffsetSeconds, lat, weatherData]);

  // DOCTRINA RISC ZERO: Lògica immutabilitzada i segura contra arrays buits que provocarien Infinity o -Infinity
  const maxGust = useMemo(() => hourlyRows.length === 0 ? 0 : Math.max(...hourlyRows.map(r => r.gust)), [hourlyRows]);
  const maxCape = useMemo(() => hourlyRows.length === 0 ? 0 : Math.max(...hourlyRows.map(r => r.cape)), [hourlyRows]);
  const totalRain = useMemo(() => hourlyRows.reduce((acc, row) => acc + (row.precip > 0 ? row.precip : 0), 0), [hourlyRows]);
  const totalSnowCm = useMemo(() => hourlyRows.reduce((acc, row) => acc + snowCmOf(row), 0), [hourlyRows]);
  const totalRainOnlyMm = Math.max(0, totalRain - totalSnowCm / SNOW_CM_PER_MM);
  const totalParts = [
      totalRainOnlyMm >= 0.05 || totalSnowCm < 0.05 ? { value: totalRainOnlyMm, unit: 'mm' } : null,
      totalSnowCm >= 0.05 ? { value: totalSnowCm, unit: 'cm' } : null
  ].filter((p): p is { value: number; unit: string } => p !== null);
  // La isoterma 0 ha de gestionar bé el null si no hi ha dades
  // La fila amb la isoterma més baixa (només les que en tenen de debò). Si és negativa es diu "< 0 m", no "-250 m".
  const minIsoRow = useMemo(() => hourlyRows.reduce<typeof hourlyRows[number] | null>(
      (lowest, row) => row.freezingLevel !== null && (lowest === null || row.freezingLevel < (lowest.freezingLevel as number)) ? row : lowest,
      null
  ), [hourlyRows]);
  const snowText = getSnowLevelText(safeLang);
  // Valor de la isoterma d'una fila: "sota terra" si hi queda per sota; amb inversió (terra glaçat, isoterma amunt)
  // la xifra és real (el sostre de la capa càlida) i va marcada.
  const isoValue = (row: typeof hourlyRows[number]) => row.freezingLevel === null
      ? '--'
      : row.freezingBelowSeaLevel ? FREEZING_BELOW_SEA_LEVEL.replace(' ', '') : String(Math.round(row.freezingLevel));
  const inversionTitle = `${snowText.inversionHint}. ${snowText.inversionPrecip}.`;

  const getGustColor = (gust: number) => {
    if (gust >= WEATHER_THRESHOLDS.WIND.EXTREME) return 'text-rose-400 drop-shadow-[0_0_8px_rgba(244,63,94,0.6)]';
    if (gust >= WEATHER_THRESHOLDS.WIND.STRONG) return 'text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.4)]';
    return 'text-emerald-400';
  };

  const getCapeColor = (capeValor: number) => {
    if (capeValor >= WEATHER_THRESHOLDS.ALERTS.CAPE_STORM) return 'text-rose-400 drop-shadow-[0_0_8px_rgba(244,63,94,0.6)]';
    if (capeValor >= WEATHER_THRESHOLDS.CAPE.MIN_STORM) return 'text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.4)]';
    return 'text-fuchsia-400';
  };

  const getRowDangerBg = (gust: number, capeValor: number) => {
    if (gust >= WEATHER_THRESHOLDS.WIND.EXTREME || capeValor >= WEATHER_THRESHOLDS.ALERTS.CAPE_STORM) return 'bg-rose-950/20';
    if (gust >= WEATHER_THRESHOLDS.WIND.STRONG || capeValor >= WEATHER_THRESHOLDS.CAPE.MIN_STORM) return 'bg-amber-950/20';
    return 'bg-transparent';
  };


  return (
    <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="regional-model-modal-title"
        className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-6 landscape:p-0 landscape:sm:p-4 bg-[#02040A]/95 backdrop-blur-3xl backdrop-saturate-150 duration-200"
    >

      <style>
        {`
          .custom-scrollbar-spatial::-webkit-scrollbar { width: 5px; }
          @media (min-width: 768px) { .custom-scrollbar-spatial::-webkit-scrollbar { width: 6px; } }
          .custom-scrollbar-spatial::-webkit-scrollbar-track { background: transparent; }
          .custom-scrollbar-spatial::-webkit-scrollbar-thumb { background: rgba(56, 189, 248, 0.15); border-radius: 8px; }
          .custom-scrollbar-spatial::-webkit-scrollbar-thumb:hover { background: rgba(56, 189, 248, 0.4); }
        `}
      </style>

      {/* Alçades en % de l'overlay (fixed inset-0) i no en dvh: als motors sense dvh el full
          creixia fins al contingut i la capçalera quedava fora de pantalla. Els calc() sumen la
          part proporcional del padding de l'overlay (1rem a sm i en apaïsat, 1.5rem a md) perquè
          els sostres segueixin sent el 88 % (retrat) i el 100 % (apaïsat) de la pantalla.
          MIN-H-0 evita l'overflow a iOS/Safari. */}
      <div className="w-full h-[96%] sm:h-auto sm:max-h-[calc(88%+1.76rem)] md:max-h-[calc(88%+2.64rem)] landscape:h-full landscape:max-h-full landscape:sm:h-auto landscape:sm:max-h-[calc(100%+2rem)] landscape:rounded-none landscape:sm:rounded-[32px] max-w-sm md:max-w-3xl lg:max-w-5xl flex flex-col min-h-0 bg-gradient-to-br from-[#0f111a]/90 to-black/80 rounded-t-[24px] sm:rounded-[32px] border-t landscape:border-t-0 sm:border border-white/5 shadow-[0_8px_32px_rgba(0,0,0,0.5)] overflow-hidden transform-gpu translate-z-0 relative duration-300">

        {/* Matriu de fons espacial */}
        <div className={MATRIX_BG}></div>
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[120%] h-48 bg-gradient-to-b from-fuchsia-900/15 via-cyan-900/5 to-transparent blur-[80px] pointer-events-none z-0"></div>

        <div className="bg-transparent border-b border-white/[0.04] p-4 md:p-6 landscape:py-2 landscape:px-4 landscape:sm:py-4 flex justify-between items-center shrink-0 relative z-20 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center gap-1.5 md:gap-5">
                <div className="flex items-center gap-3">
                    <div className="relative flex items-center justify-center bg-fuchsia-500/10 border border-fuchsia-500/30 text-fuchsia-400 text-[10px] font-black px-2.5 py-1 rounded uppercase tracking-[0.2em] shadow-[inset_0_1px_4px_rgba(192,38,211,0.2)]">
                        <span className="absolute -left-1 -top-1 flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-fuchsia-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-fuchsia-500 shadow-[0_0_8px_#d946ef]"></span>
                        </span>
                        {model.label}
                    </div>
                    <div className="flex flex-col">
                        <h2 id="regional-model-modal-title" className="text-xl md:text-2xl font-black text-white tracking-tighter drop-shadow-md flex items-center gap-2 leading-none">
                            {t.highRes}
                        </h2>
                        <span className="text-[10px] md:text-xs text-slate-400 font-bold tracking-widest uppercase mt-0.5">
                            {t.grid.replace('{km}', formatDecimal(model.resolutionKm, lang, 1, true)).replace(/^Malla de (1[\d,]*) km$/, "Malla d'$1 km")} <span className="text-cyan-500/50 mx-1">•</span> {t.elev}: {Math.round(regionalData?.elevation || 0)}m
                        </span>
                    </div>
                </div>
            </div>

            <button onClick={handleTacticalClose} aria-label={t.closeConsole} className="p-2.5 bg-black/40 border border-white/5 rounded-full text-slate-400 hover:bg-white/10 hover:text-white active:scale-90 transition-all duration-200 group relative backdrop-blur-md shadow-inner">
                <X className="w-5 h-5 group-hover:rotate-90 transition-transform duration-300" />
                <span className="absolute -bottom-8 left-1/2 -translate-x-1/2 text-[10px] font-mono font-bold text-slate-400 opacity-0 group-hover:opacity-100 hidden md:block transition-opacity">ESC</span>
            </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar-spatial relative z-10" ref={listRef}>
            {loading && (
                <div className="flex flex-col items-center justify-center h-[60dvh] space-y-6 relative z-10">
                    <div className="relative w-16 h-16 flex items-center justify-center">
                        <div className="absolute inset-0 border-[3px] border-cyan-900/20 rounded-full shadow-[0_0_15px_rgba(6,182,212,0.1)]"></div>
                        <div className="absolute inset-0 border-[3px] border-cyan-400 border-t-transparent border-l-transparent rounded-full animate-spin"></div>
                        <Activity className="w-6 h-6 text-cyan-400 animate-pulse drop-shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
                    </div>
                    <p className="text-cyan-400/80 text-[10px] md:text-xs font-mono font-bold tracking-widest uppercase animate-pulse">{t.decoding}</p>
                </div>
            )}

            {error && (
                <div className="p-10 text-center flex flex-col items-center justify-center h-[60dvh] relative z-10">
                    <div className="w-20 h-20 rounded-full bg-rose-950/40 border border-rose-500/30 shadow-[inset_0_1px_8px_rgba(244,63,94,0.3)] flex items-center justify-center mb-5 relative backdrop-blur-sm">
                        <div className="absolute inset-0 rounded-full border border-rose-500/30 animate-ping opacity-50"></div>
                        <AlertOctagon className="w-10 h-10 text-rose-500 drop-shadow-[0_0_12px_rgba(244,63,94,0.6)]" />
                    </div>
                    <p className="text-white text-xl font-black mb-2 tracking-tight drop-shadow-md">{t.signalLost}</p>
                    <p className="text-slate-400 text-xs sm:text-sm font-mono font-bold mb-8 max-w-md">{error}</p>
                    <button onClick={handleTacticalClose} className="px-8 py-3 bg-white/5 border border-white/10 hover:bg-white/10 text-white rounded-xl text-xs font-black uppercase tracking-widest transition-all active:scale-95 shadow-sm backdrop-blur-md">{t.closeConsole}</button>
                </div>
            )}

            {regionalData && !loading && (
                <div className="duration-500 flex flex-col relative z-10">

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-4 p-3 md:p-6 landscape:p-2 landscape:px-4 landscape:sm:p-6 bg-black/60 border-b border-white/5 sticky top-0 z-30 backdrop-blur-xl shadow-md">

                         {/* PRECIPITACIÓ (Amb glow si hi ha pluja) */}
                         <div className={`flex flex-col p-2.5 sm:p-3 md:p-4 rounded-xl sm:rounded-2xl border backdrop-blur-sm relative overflow-hidden group transition-colors duration-500 ${totalRain > 0 ? 'bg-cyan-950/20 border-cyan-900/40 shadow-[inset_0_1px_4px_rgba(6,182,212,0.1)]' : 'bg-white/[0.02] border-white/5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.02)]'}`}>
                            <div className="flex items-center gap-1.5 md:gap-2 mb-1.5 md:mb-2">
                                <div className={`p-1 sm:p-1.5 rounded-lg transition-colors ${totalRain > 0 ? 'bg-cyan-900/40 text-cyan-400' : 'bg-white/5 text-slate-400 group-hover:bg-white/10'}`}>
                                    <Droplets className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
                                </div>
                                <span className={`text-[10px] uppercase font-bold tracking-widest ${totalRain > 0 ? 'text-cyan-200' : 'text-slate-400'}`}>{t.precip}</span>
                            </div>
                            <div className={`text-xl sm:text-2xl md:text-3xl font-black tracking-tighter ${totalRain > 0 ? 'text-white drop-shadow-[0_0_8px_rgba(34,211,238,0.4)]' : 'text-slate-200'}`}>
                                {totalParts.map((part, i) => (
                                    <span key={part.unit} data-testid={`regional-total-${part.unit}`}>
                                        {i > 0 && <span className="text-slate-500 font-bold mx-1.5">·</span>}
                                        {formatDecimal(part.value, safeLang)}<span className={`text-[10px] md:text-xs font-bold ml-1 ${totalRain > 0 ? 'text-cyan-400' : 'text-slate-400'}`}>{part.unit}</span>
                                    </span>
                                ))}
                            </div>
                         </div>

                         {/* RATXA MÀXIMA (Amb colors de perill si se superen llindars) */}
                         <div className={`flex flex-col p-2.5 sm:p-3 md:p-4 rounded-xl sm:rounded-2xl border backdrop-blur-sm relative overflow-hidden group transition-colors duration-500 ${maxGust >= WEATHER_THRESHOLDS.WIND.EXTREME ? 'bg-rose-950/20 border-rose-900/40 shadow-[inset_0_1px_4px_rgba(244,63,94,0.1)]' : maxGust >= WEATHER_THRESHOLDS.WIND.STRONG ? 'bg-amber-950/20 border-amber-900/40 shadow-[inset_0_1px_4px_rgba(251,191,36,0.1)]' : 'bg-white/[0.02] border-white/5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.02)]'}`}>
                            <div className="flex items-center gap-1.5 md:gap-2 mb-1.5 md:mb-2">
                                <div className={`p-1 sm:p-1.5 rounded-lg transition-colors ${maxGust >= WEATHER_THRESHOLDS.WIND.EXTREME ? 'bg-rose-900/40 text-rose-400' : maxGust >= WEATHER_THRESHOLDS.WIND.STRONG ? 'bg-amber-900/40 text-amber-400' : 'bg-white/5 text-slate-400 group-hover:bg-white/10'}`}>
                                    <Wind className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
                                </div>
                                <span className={`text-[10px] uppercase font-bold tracking-widest ${maxGust >= WEATHER_THRESHOLDS.WIND.EXTREME ? 'text-rose-200' : maxGust >= WEATHER_THRESHOLDS.WIND.STRONG ? 'text-amber-200' : 'text-slate-400'}`}>{t.maxGust}</span>
                            </div>
                            <div className={`text-xl sm:text-2xl md:text-3xl font-black tracking-tighter ${getGustColor(maxGust)}`}>
                                {Math.round(maxGust)}<span className={`text-[10px] md:text-xs font-bold ml-1 ${maxGust >= WEATHER_THRESHOLDS.WIND.STRONG ? 'opacity-80' : 'opacity-50 text-white'}`}>km/h</span>
                            </div>
                         </div>

                         {/* ISOTERMA 0 */}
                         <div className="flex flex-col p-2.5 sm:p-3 md:p-4 rounded-xl sm:rounded-2xl bg-white/[0.02] border border-white/5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.02)] backdrop-blur-sm relative overflow-hidden group">
                            <div className="flex items-center gap-1.5 md:gap-2 mb-1.5 md:mb-2">
                                <div className="p-1 sm:p-1.5 rounded-lg bg-white/5 text-slate-400 group-hover:bg-white/10 transition-colors">
                                    <Mountain className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
                                </div>
                                <span className="text-[10px] uppercase text-slate-400 font-bold tracking-widest">{t.minIso}</span>
                            </div>
                            <div className="text-xl sm:text-2xl md:text-3xl font-black text-slate-200 tracking-tighter">
                                {minIsoRow && minIsoRow.freezingLevel !== null
                                    ? (minIsoRow.freezingBelowSeaLevel ? FREEZING_BELOW_SEA_LEVEL : Math.round(minIsoRow.freezingLevel))
                                    : '--'}<span className="text-[10px] md:text-xs font-bold ml-1 text-slate-400">m</span>
                            </div>
                         </div>

                         {/* INESTABILITAT (CAPE amb colors de perill) */}
                         <div className={`flex flex-col p-2.5 sm:p-3 md:p-4 rounded-xl sm:rounded-2xl border backdrop-blur-sm relative overflow-hidden group transition-colors duration-500 ${maxCape >= WEATHER_THRESHOLDS.ALERTS.CAPE_STORM ? 'bg-rose-950/20 border-rose-900/40 shadow-[inset_0_1px_4px_rgba(244,63,94,0.1)]' : maxCape >= WEATHER_THRESHOLDS.CAPE.MIN_STORM ? 'bg-amber-950/20 border-amber-900/40 shadow-[inset_0_1px_4px_rgba(251,191,36,0.1)]' : 'bg-white/[0.02] border-white/5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.02)]'}`}>
                            <div className="flex items-center gap-1.5 md:gap-2 mb-1.5 md:mb-2">
                                <div className={`p-1 sm:p-1.5 rounded-lg transition-colors ${maxCape >= WEATHER_THRESHOLDS.ALERTS.CAPE_STORM ? 'bg-rose-900/40 text-rose-400' : maxCape >= WEATHER_THRESHOLDS.CAPE.MIN_STORM ? 'bg-amber-900/40 text-amber-400' : 'bg-white/5 text-slate-400 group-hover:bg-white/10'}`}>
                                    <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
                                </div>
                                <span className={`text-[10px] uppercase font-bold tracking-widest ${maxCape >= WEATHER_THRESHOLDS.ALERTS.CAPE_STORM ? 'text-rose-200' : maxCape >= WEATHER_THRESHOLDS.CAPE.MIN_STORM ? 'text-amber-200' : 'text-slate-400'}`}>{t.cape}</span>
                            </div>
                            <div className={`text-xl sm:text-2xl md:text-3xl font-black tracking-tighter ${getCapeColor(maxCape)}`}>
                                {Math.round(maxCape)}<span className={`text-[10px] md:text-xs font-bold ml-1 ${maxCape >= WEATHER_THRESHOLDS.CAPE.MIN_STORM ? 'opacity-80' : 'opacity-50 text-white'}`}>J/kg</span>
                            </div>
                         </div>
                    </div>

                    <div className="flex flex-col pb-6 md:pb-10">
                        {hourlyRows.length === 0 ? (
                            <div className="p-20 text-center flex flex-col items-center">
                                <ShieldCheck className="w-10 h-10 text-slate-700/50 mb-4" />
                                <span className="text-slate-400 text-xs md:text-sm font-mono font-bold uppercase tracking-widest">{t.noData}</span>
                            </div>
                        ) : (
                            hourlyRows.map((row, index) => {
                                const isNewDay = index === 0 || (index > 0 && hourlyRows[index-1].date !== row.date);
                                const isRaining = row.precip >= 0.05;
                                const isSnow = (row.code >= 71 && row.code <= 77) || row.code === 85 || row.code === 86;
                                const stormRisk = row.cape > WEATHER_THRESHOLDS.CAPE.MIN_STORM;

                                const maxWindScale = 120;
                                const windWidth = Math.min(100, (row.wind / maxWindScale) * 100);
                                const gustWidth = Math.min(100 - windWidth, Math.max(0, ((row.gust - row.wind) / maxWindScale) * 100));

                                return (
                                    <div key={row.time}>
                                        {isNewDay && (
                                            <div className="bg-black/80 py-2 md:py-3 px-4 sm:px-6 text-[10px] md:text-xs font-black uppercase text-cyan-400 tracking-[0.2em] border-y border-white/5 flex items-center gap-3 sticky top-[95px] sm:top-[120px] md:top-[150px] z-20 backdrop-blur-xl shadow-[0_4px_20px_rgba(0,0,0,0.5)]">
                                                <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]"></div>
                                                {(() => {
                                                    // [FIX PRECISIÓ] Mateix fix que a l'extracció d'hourlyRows: "avui"/"demà"
                                                    // amb l'hora local de la ubicació, no la del dispositiu.
                                                    const locationNow = new Date(new Date().getTime() + utcOffsetSeconds * 1000);
                                                    const today = locationNow.toISOString().split('T')[0];
                                                    const tomorrowDate = new Date(locationNow.getTime() + 86400000);
                                                    const tomorrowStr = tomorrowDate.toISOString().split('T')[0];

                                                    if (row.date === today) return t.today;
                                                    if (row.date === tomorrowStr) return t.tomorrow;

                                                    return new Intl.DateTimeFormat(dateLocale, { weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(row.date + 'T12:00:00'));
                                                })()}
                                            </div>
                                        )}

                                        <div className={`flex items-center justify-between p-3.5 sm:p-4 px-4 sm:px-6 border-b border-white/[0.02] transition-colors ${getRowDangerBg(row.gust, row.cape)} ${isRaining ? 'bg-cyan-900/[0.05]' : ''} hover:bg-white/[0.04] group`}>

                                            <div className="flex items-center gap-3 sm:gap-4 w-[25%] md:w-1/4">
                                                <div className="flex flex-col">
                                                    <div className="text-sm sm:text-base md:text-lg font-bold text-slate-300 tabular-nums tracking-tighter">
                                                        {String(row.hour).padStart(2, '0')}<span className="text-[10px] text-slate-600 font-bold ml-[1px]">:00</span>
                                                    </div>
                                                    {stormRisk && (
                                                        <div className="flex items-center gap-1 mt-0.5 text-rose-400">
                                                            <Zap className="w-2.5 h-2.5 fill-current" />
                                                            <span className="text-[10px] font-black uppercase tracking-wider hidden sm:inline">{t.storm}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="filter drop-shadow-xl shrink-0 w-8 h-8 md:w-11 md:h-11 flex items-center justify-center">
                                                    {getWeatherIcon(row.code, "w-full h-full", row.isDay, row.precip > 0 ? 90 : 0, row.wind, row.temp, row.precip, row.iconCloudCover)}
                                                </div>
                                            </div>

                                            <div className="flex-1 flex flex-col sm:flex-row sm:justify-center items-end sm:items-center gap-1 sm:gap-6 pr-4 sm:pr-0">
                                                <div className="flex items-center gap-4">
                                                    <div className="flex flex-col items-end sm:items-center">
                                                        <div className="text-xl sm:text-2xl md:text-3xl font-black text-white tabular-nums tracking-tighter drop-shadow-sm w-12 sm:w-14 text-right sm:text-center">
                                                            {Math.round(row.temp)}<span className="text-xs md:text-sm text-slate-400 font-bold ml-[1px]">°</span>
                                                        </div>

                                                        <div className="flex md:hidden items-center gap-1 mt-[-2px]" title={row.freezingInversion ? inversionTitle : undefined}>
                                                            <span className="text-[10px] text-slate-400 font-mono uppercase tracking-widest">{t.isoShort}</span>
                                                            <span className={`text-[10px] font-bold tabular-nums whitespace-nowrap ${row.freezingInversion ? 'text-amber-300' : 'text-slate-300'}`}>{isoValue(row)}</span>
                                                            {row.freezingInversion && <span className="text-[9px] font-black uppercase text-amber-300/80">{snowText.inversionShort}</span>}
                                                        </div>
                                                    </div>

                                                    <div className="hidden md:flex flex-col items-center justify-center w-14" title={row.freezingInversion ? inversionTitle : undefined}>
                                                        <span className="text-[10px] text-slate-400 font-mono font-bold mb-0.5 uppercase">{t.iso0}</span>
                                                        <span className={`font-bold tabular-nums text-center text-xs ${row.freezingInversion ? 'text-amber-300' : 'text-slate-300'}`}>{isoValue(row)}</span>
                                                        {row.freezingInversion && <span className="text-[9px] font-black uppercase tracking-widest text-amber-300/80 leading-none mt-0.5">{snowText.inversionShort}</span>}
                                                    </div>
                                                </div>

                                                <div className="min-w-[45px] sm:w-[72px] flex justify-end sm:justify-start">
                                                    {row.precip > 0 ? (
                                                        <div className="flex items-center gap-1.5 text-cyan-100 font-bold text-[10px] sm:text-xs bg-cyan-950/60 px-2 sm:px-2.5 py-1 rounded-md border border-cyan-500/30 shadow-[inset_0_1px_4px_rgba(6,182,212,0.2)] relative overflow-hidden">
                                                            <div className="absolute bottom-0 left-0 w-full bg-cyan-500/30 transition-all duration-500" style={{ height: `${Math.min(100, (row.precip / 10) * 100)}%` }}></div>
                                                            {isSnow ? <Snowflake className="w-3 h-3 text-cyan-300 relative z-10" /> : <Droplets className="w-3 h-3 text-cyan-400 relative z-10 drop-shadow-[0_0_3px_rgba(34,211,238,0.8)]" />}
                                                            <span className="relative z-10 whitespace-nowrap" data-testid="regional-row-precip">
                                                                {precipKind(row.precip, snowCmOf(row)) === 'snow'
                                                                    ? <>{formatDecimal(snowCmOf(row), safeLang)}<span className="ml-0.5 text-[9px] opacity-70">cm</span></>
                                                                    : <>{formatDecimal(row.precip, safeLang)}<span className="ml-0.5 text-[9px] opacity-70">mm</span></>}
                                                            </span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-[10px] font-mono font-bold text-slate-700/50">-</span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="w-[30%] sm:w-1/4 flex flex-col items-end justify-center">
                                                <div className="flex items-center justify-end gap-1.5 md:gap-2 text-sm md:text-base font-bold text-slate-200 tabular-nums">
                                                    <ArrowUp
                                                        className="w-3 h-3 md:w-3.5 md:h-3.5 text-cyan-500/60 transition-transform duration-500"
                                                        style={{ transform: `rotate(${windArrowRotation(row.windDir)}deg)` }}
                                                    />
                                                    <span className={getGustColor(row.wind)}>{Math.round(row.wind)}</span>
                                                    {row.gust > row.wind + 5 && (
                                                        <span className={`text-[10px] md:text-xs font-black ${getGustColor(row.gust)}`}>
                                                            {Math.round(row.gust)}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="w-14 sm:w-24 h-1.5 bg-black/60 rounded-full mt-1.5 flex overflow-hidden border border-white/5 shadow-[inset_0_1px_4px_rgba(0,0,0,0.8)]">
                                                    <div className="h-full bg-slate-500/80 rounded-l-full transition-all duration-500" style={{ width: `${windWidth}%` }}></div>
                                                    {row.gust > row.wind && (
                                                        <div className={`h-full transition-all duration-500 shadow-[0_0_5px_currentColor] ${row.gust >= WEATHER_THRESHOLDS.WIND.EXTREME ? 'bg-rose-500' : row.gust >= WEATHER_THRESHOLDS.WIND.STRONG ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${gustWidth}%` }}></div>
                                                    )}
                                                </div>
                                            </div>

                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
      </div>
    </div>
  );
}
