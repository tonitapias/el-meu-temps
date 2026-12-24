import { Eye, Mountain, CloudOff } from 'lucide-react';
import { VisibilityWidgetProps } from './widgetTypes';
import { WIDGET_BASE_STYLE, CARD_VEIL, TITLE_STYLE, MATRIX_BG } from './widgetStyles';
import { WEATHER_THRESHOLDS } from '../../constants/weatherConfig';
import { formatVisibilityKm } from '../../utils/visibilityDisplay';
import { VISIBILITY_LEVEL_LABEL, visibilityLevel } from '../../utils/visibilityLevel';

const { VISIBILITY } = WEATHER_THRESHOLDS;

// Diccionari Tàctic Local per a Risc Zero
const VIS_TRANS = {
  ca: { title: "VISIBILITAT", nodata: "SENSE DADES" },
  en: { title: "VISIBILITY", nodata: "NO DATA" },
  es: { title: "VISIBILIDAD", nodata: "SIN DATOS" },
  fr: { title: "VISIBILITÉ", nodata: "PAS DE DONNÉES" }
};

export const VisibilityWidget = ({ visibility, bound = null, lang = 'ca' }: VisibilityWidgetProps) => {
  // DOCTRINA RISC ZERO: Resolució d'idioma estricta i sense 'any'
  const safeLang = (lang && VIS_TRANS[lang as keyof typeof VIS_TRANS]) ? (lang as keyof typeof VIS_TRANS) : 'ca';
  const t = VIS_TRANS[safeLang];

  // Risc Zero: Diferenciar estricament 0 metres de "pèrdua de senyal"
  const hasValidData = typeof visibility === 'number' && !isNaN(visibility);
  const safeVis = hasValidData ? Math.max(0, visibility) : 0;
  // Amb límit ("≥2" / "≤1"): la visibilitat del model no es creu si la política de boira no la confirma.
  const visibilityKm = hasValidData ? formatVisibilityKm(safeVis, bound, safeLang) : '--';
  
  // Lògica d'estat visual
  // El nom de la banda, el mateix que a la fila de la llista del Detall (utils/visibilityLevel.ts).
  const status = hasValidData ? VISIBILITY_LEVEL_LABEL[safeLang][visibilityLevel(safeVis)] : t.nodata;
  let blurClass = "opacity-20"; 
  let colorClass = "text-slate-400";
  let progress = 0;
  let bgGlow = "from-slate-900/50 to-black/80";
  let borderColor = "border-slate-700/50";

  if (hasValidData) {
    if (safeVis >= VISIBILITY.GOOD) {
      blurClass = "blur-none opacity-20";
      colorClass = "text-emerald-400";
      progress = 100;
      bgGlow = "from-emerald-950/10 to-black/80";
      borderColor = "border-emerald-500/20";
    } else if (safeVis >= VISIBILITY.HAZE) {
      blurClass = "blur-[1px] opacity-30";
      colorClass = "text-sky-400";
      progress = 75;
      bgGlow = "from-sky-950/20 to-black/80";
      borderColor = "border-sky-500/20";
    } else if (safeVis >= VISIBILITY.FOG) {
      blurClass = "blur-[2px] opacity-40";
      colorClass = "text-amber-400";
      progress = 40;
      bgGlow = "from-amber-950/20 to-black/80";
      borderColor = "border-amber-500/20";
    } else {
      blurClass = "blur-[4px] opacity-60"; 
      colorClass = "text-rose-500";
      progress = 15; // Un mínim visual de barra per ubicar l'indicador
      bgGlow = "from-rose-950/20 to-black/80";
      borderColor = "border-rose-500/30";
    }
  }

  // SPATIAL UI BASE AMB MATRIU DE FONS
  const SPATIAL_WIDGET_STYLE = `${WIDGET_BASE_STYLE} ${CARD_VEIL} relative overflow-hidden bg-gradient-to-br transition-colors duration-700 ${bgGlow} border ${hasValidData ? borderColor : 'border-slate-700/50'} shadow-[0_8px_32px_rgba(0,0,0,0.5)] transform-gpu p-3 sm:p-4 flex flex-col justify-between select-none`;

  return (
    <div className={SPATIAL_WIDGET_STYLE}>
      {/* Matriu Tàctica */}
      <div className={MATRIX_BG}></div>
      
      {/* CAPÇALERA */}
      <div className={`${TITLE_STYLE.replace('mb-4', 'mb-1')} flex items-center gap-1.5 z-20 relative`}>
        {hasValidData ? (
            <Eye className="w-4 h-4 text-indigo-300 drop-shadow-[0_0_8px_rgba(165,180,252,0.5)] transition-colors duration-500" />
        ) : (
            <CloudOff className="w-4 h-4 text-slate-400" />
        )}
        <span className="tracking-wider text-slate-200">
          {t.title}
        </span>
      </div>

      {/* DADA PRINCIPAL */}
      <div className={`relative z-20 flex flex-col items-center mt-2 py-3 rounded-xl border flex-1 justify-center transition-colors duration-500 ${hasValidData ? 'bg-black/55 border-white/5' : 'bg-slate-900/55 border-slate-700/50'}`}>
        <div className="flex items-baseline gap-1.5">
          <span className={`text-4xl sm:text-5xl font-black tabular-nums tracking-tighter leading-none transition-colors duration-500 ${hasValidData ? colorClass + ' drop-shadow-[0_0_12px_currentColor]' : 'text-slate-600'}`}>
            {visibilityKm}
          </span>
          <span className={`text-xs font-black uppercase tracking-widest transition-colors duration-500 ${hasValidData ? 'text-slate-400' : 'text-slate-600'}`}>km</span>
        </div>
        
        <div className={`mt-2 flex items-center justify-center px-3 py-1 rounded-md border shadow-inner transition-colors duration-500 ${hasValidData ? 'bg-[#0f111a] border-white/10 ' + colorClass : 'bg-slate-800/50 border-slate-700/50 text-slate-400'}`}>
            <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest opacity-90">
                {status}
            </span>
        </div>
      </div>

      {/* EFECTE VISUAL (MUNTANYA AMB BOIRA DINÀMICA) */}
      <div className="absolute bottom-3 right-3 pointer-events-none z-10">
        <Mountain className={`w-16 h-16 sm:w-20 sm:h-20 transition-all duration-1000 ${hasValidData ? 'text-slate-300' : 'text-slate-600'} ${blurClass}`} />
      </div>
      
      {/* BARRA DE PROGRÉS TÀCTICA */}
      <div className={`w-full h-1.5 rounded-full mt-3 overflow-hidden z-20 border shadow-inner relative transition-colors duration-500 ${hasValidData ? 'bg-[#0f111a] border-white/5' : 'bg-slate-900/50 border-slate-800'}`}>
        
        {/* Marques de calibratge absolutes (Ticks) */}
        <div className="absolute inset-0 z-10 pointer-events-none">
            <div className="absolute h-full w-px bg-white/20" style={{ left: '15%' }}></div>
            <div className="absolute h-full w-px bg-white/20" style={{ left: '40%' }}></div>
            <div className="absolute h-full w-px bg-white/20" style={{ left: '75%' }}></div>
        </div>

        <div 
          className={`h-full rounded-full transition-all duration-1000 ease-out ${hasValidData ? colorClass.replace('text-', 'bg-') + ' shadow-[0_0_8px_currentColor]' : 'bg-transparent'}`}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
};