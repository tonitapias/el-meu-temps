// src/components/widgets/UVIndexWidget.tsx
import React from 'react';
import { Sun, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Language } from '../../translations';
import { MATRIX_BG, CARD_VEIL } from './widgetStyles';
import { getUVCategory } from '../../utils/uvIndexUtils';
import { formatDecimal } from '../../utils/formatters';

interface UVIndexWidgetProps {
  uvIndex?: number | null;
  lang?: Language;
}

export const UVIndexWidget: React.FC<UVIndexWidgetProps> = ({ uvIndex, lang = 'ca' }) => {
  // Risc Zero: Protecció matemàtica contra nuls
  const isDataMissing = uvIndex === null || uvIndex === undefined || isNaN(uvIndex);
  const safeUV = isDataMissing ? 0 : uvIndex;
  
  const category = getUVCategory(safeUV);
  
  // Garantim el tipatge en l'accés al diccionari i la caiguda a Català si falta la key
  const safeLang = lang as Language;
  const displayLabel = category.label[safeLang] || category.label['ca'];
  const actionLabel = category.action[safeLang] || category.action['ca'];
  
  const requiresShield = safeUV >= 6;
  
  // SPATIAL UI - GEOMETRIA RADAR 270 GRAUS
  const RADIUS = 42; 
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS; // Aprox 263.89
  
  // 75% cercle, 25% buit inferior
  const GAUGE_LENGTH = CIRCUMFERENCE * 0.75;
  const GAP_LENGTH = CIRCUMFERENCE * 0.25;
  
  // DOCTRINA RISC ZERO (Muntanya): L'escala base de l'OMS és 11+, però a l'estiu a les cotes altes pot arribar a 13-14.
  // Escalem dinàmicament l'anell base si el valor supera 12 perquè mai superi el 100% de la longitud.
  const maxGaugeUV = Math.max(12, safeUV); 
  const clampedUV = Math.max(0, safeUV); 
  
  const fillPercentage = isDataMissing ? 0 : (clampedUV / maxGaugeUV);
  const strokeDashoffset = GAUGE_LENGTH - (fillPercentage * GAUGE_LENGTH);
  // A «0,0» (de nit) no hi ha res a pintar: amb les puntes rodones, un traç de llargada zero encara deixa un punt.
  const isRingEmpty = isDataMissing || clampedUV < 0.05;


  return (
    <div className={`flex flex-col h-full p-4 md:p-5 relative group overflow-hidden ${CARD_VEIL} rounded-2xl border shadow-[0_8px_32px_rgba(0,0,0,0.5)] transform-gpu transition-colors duration-700 ${isDataMissing ? 'bg-gradient-to-br from-slate-900/50 to-black/80 border-slate-700/50' : 'bg-gradient-to-br from-black/60 to-[#0f111a]/80 border-white/5'}`}>
      
      <div className={MATRIX_BG}></div>

      {/* Resplendor Atmosfèric: Reacciona a l'índex UV, apagat si no hi ha dades */}
      {!isDataMissing && safeUV > 3 && (
        <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 rounded-full blur-[60px] opacity-15 ${category.color.replace('text-', 'bg-')} transition-all duration-1000 pointer-events-none transform-gpu z-0`} />
      )}

      {/* Capçalera */}
      <div className="flex items-center justify-between mb-2 relative z-10">
        <div className="flex items-center gap-2">
          <Sun className={`w-4 h-4 transition-colors duration-500 ${isDataMissing ? 'text-slate-400' : category.color} ${!isDataMissing && requiresShield ? 'animate-pulse ' + category.glow : ''}`} />
          <span className="text-[10px] text-slate-400 font-black uppercase tracking-widest">
            {lang === 'ca' ? "Índex UV" : lang === 'es' ? "Índice UV" : lang === 'en' ? "UV Index" : "Indice UV"}
          </span>
        </div>
      </div>

      {/* Contenidor Principal del Radar */}
      <div className="flex-1 flex flex-col items-center justify-center relative z-10 w-full mt-2">
        <div className="relative w-full max-w-[160px] aspect-square flex justify-center items-center mx-auto">
          
          {/* Llenç SVG 270 Graus */}
          <svg 
            viewBox="0 0 100 100" 
            className="absolute inset-0 w-full h-full overflow-visible transform-gpu drop-shadow-lg"
            // Rotem 135 graus per posar l'inici del traçat a sota a l'esquerra
            style={{ transform: 'rotate(135deg)' }}
          >
            {/* Carril de Fons (Track) */}
            <circle 
              cx="50" cy="50" r={RADIUS}
              fill="none" 
              stroke="rgba(255,255,255,0.05)" 
              strokeWidth="7" 
              strokeLinecap="round"
              strokeDasharray={`${GAUGE_LENGTH} ${GAP_LENGTH}`}
              strokeDashoffset="0"
            />
            
            {/* Indicador de Valor UV (Progress) */}
            <circle 
              cx="50" cy="50" r={RADIUS}
              fill="none" 
              data-testid="uv-ring"
              className={`transition-all duration-1000 ease-out ${isRingEmpty ? 'text-transparent' : category.color}`}
              stroke="currentColor"
              strokeWidth="7" 
              strokeLinecap="round"
              // El buit fa tota la volta: amb només el quart de sota, el traç es repetia i l'anell sempre semblava ple.
              strokeDasharray={`${GAUGE_LENGTH} ${CIRCUMFERENCE}`}
              strokeDashoffset={strokeDashoffset}
              style={{ filter: !isDataMissing && safeUV > 3 ? 'drop-shadow(0px 0px 6px currentColor)' : 'none' }}
            />
          </svg>

          {/* Dades Centrals Flotants */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            {/* Sol Hologràfic Giratori al Fons */}
            {!isDataMissing && safeUV > 0 && (
               <Sun 
                 className={`absolute w-20 h-20 opacity-5 ${category.color} blur-sm transition-all duration-1000 z-0`} 
                 style={{ animation: 'spin 15s linear infinite' }}
               />
            )}
            
            <span className={`text-4xl sm:text-5xl font-mono font-black tabular-nums tracking-tighter leading-none relative z-10 transition-colors duration-500 ${isDataMissing ? 'text-slate-600' : 'text-white drop-shadow-md'}`}>
              {isDataMissing ? '--' : formatDecimal(safeUV, safeLang)}
            </span>
            <span className={`text-[10px] sm:text-[11px] font-black tracking-widest mt-1 uppercase relative z-10 transition-colors duration-500 ${isDataMissing ? 'text-slate-600' : category.color}`}>
              {isDataMissing ? 'NO DATA' : displayLabel}
            </span>
          </div>

          {/* Etiqueta d'Acció (Ancorada al buit inferior) */}
          <div className="absolute -bottom-2 w-full flex justify-center z-20">
            {!isDataMissing && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0a0b10] border border-white/10 shadow-[0_4px_12px_rgba(0,0,0,0.5)]">
                {requiresShield ? (
                  <ShieldAlert className={`w-3.5 h-3.5 ${category.color}`} />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                )}
                <span className={`text-[10px] font-bold uppercase tracking-wider ${requiresShield ? category.color : 'text-emerald-500'}`}>
                  {actionLabel}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};