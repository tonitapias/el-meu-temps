import type { ReactNode } from 'react';
import { ArrowUp, ArrowDown, Haze } from 'lucide-react';
import { safeVal } from '../widgets/widgetHelpers';

interface MainTemperatureDisplayProps {
  temp: number | null;
  max: number | null;
  min: number | null;
  weatherLabel: string;
  /** D'on surt l'etiqueta quan no és de la previsió ("radar"), amb l'explicació al títol; null, de la previsió. */
  labelSource?: { text: string; title: string } | null;
  statusColor: string;
  /** Avís d'aerosols (pols/partícules): nom de l'avís; null/absent si no n'hi ha. */
  advisoryLabel?: string | null;
  /** Xifra amb la unitat ("438 µg/m³"): es mostra SENSE majúscules, perquè `uppercase` converteix µg en ΜG (sembla mg). */
  advisoryValue?: string;
  advisoryTitle?: string;
  /**
   * Targeta compacta (mòbil): la icona del temps, a la mateixa fila que la xifra. Només competeix amb l'amplada
   * de la xifra, no amb la de l'etiqueta ("PARCIALMENT ENNUVOLAT"), que va a sota: si no, una etiqueta llarga
   * la feia baixar i la targeta s'allargava. Si ni així hi cap (p. ex. "-12°" a 320 px), baixa a sota.
   */
  aside?: ReactNode;
}

export const MainTemperatureDisplay = ({ temp, max, min, weatherLabel, labelSource, statusColor, advisoryLabel, advisoryValue, advisoryTitle, aside }: MainTemperatureDisplayProps) => {
  // DOCTRINA RISC ZERO: Validació estricta numèrica per separar 0°C (Glaçada) de null (Sense Dades)
  const isValidTemp = typeof temp === 'number' && !isNaN(temp);
  const isValidMax = typeof max === 'number' && !isNaN(max);
  const isValidMin = typeof min === 'number' && !isNaN(min);

  // "-33°" té 4 caràcters (mono) contra els 3 de "23°": a mida plena desquadra la targeta.
  // Amb 4 o més, la xifra es redueix a 3/4 perquè ocupi la mateixa amplada que una de 3.
  const tempText = `${safeVal(temp)}°`;
  const tempSize = tempText.length >= 4
    ? 'text-[4.5rem] sm:text-[6rem] md:text-[7.5rem]'
    : 'text-[6rem] sm:text-[8rem] md:text-[10rem]';

  const temperatureNumber = (
    <div className="relative leading-none">
        <p data-testid="current-temp" className={`${tempSize} font-mono font-medium tracking-tighter tabular-nums drop-shadow-2xl z-10 relative transition-colors duration-700 ${isValidTemp ? 'text-white' : 'text-slate-600'}`}>
            {tempText}
        </p>

        {/* SPATIAL UI: Aura atmosfèrica de la temperatura (S'apaga si perdem senyal) */}
        <div className={`absolute inset-0 ${tempSize} font-mono font-medium blur-[40px] opacity-20 select-none pointer-events-none tracking-tighter tabular-nums transition-colors duration-1000 ${isValidTemp ? 'text-indigo-400' : 'text-transparent'}`}>
            {tempText}
        </div>
    </div>
  );

  return (
    <div className="mt-8 md:mt-12 flex flex-col md:flex-row md:flex-wrap items-baseline md:items-end gap-6 relative z-10">

        {/* TEMPERATURA PRINCIPAL (amb la icona al costat a la targeta compacta) */}
        {aside ? (
          <div className="w-full flex flex-wrap items-start justify-between gap-x-3">
            {temperatureNumber}
            <div className="ml-auto shrink-0">{aside}</div>
          </div>
        ) : temperatureNumber}

        {/* MÈTRIQUES I ESTAT */}
        <div className="flex flex-col gap-4 pb-6 md:pb-10 min-w-[140px] z-10 relative">
            
            {/* Càpsula d'Estat Meteorològic (Spatial UI) */}
            <div className={`flex items-center gap-3 px-3 py-1.5 rounded-full border w-fit shadow-[inset_0_1px_4px_rgba(255,255,255,0.1)] transition-colors duration-500 ${isValidTemp ? 'bg-black/40 border-white/10' : 'bg-slate-900/50 border-slate-700/50'}`}>
                <span className={`shrink-0 w-2 h-2 rounded-full transition-colors duration-500 ${isValidTemp ? statusColor : 'bg-slate-600'}`}></span>
                <span className={`text-xs font-black uppercase tracking-wider transition-colors duration-500 ${isValidTemp ? 'text-white' : 'text-slate-400'}`}>
                    {weatherLabel}
                    {/* Blau, com els avisos del radar. El punt i la paraula, sempre a la mateixa línia. */}
                    {labelSource && <>{' '}<span title={labelSource.title} className="font-bold text-sky-300 whitespace-nowrap">· {labelSource.text}</span></>}
                </span>
            </div>

            {/* Avís d'aerosols: només informa de la càrrega de pols/partícules (CAMS), mai de la visibilitat */}
            {advisoryLabel && (
                <div role="status" title={advisoryTitle} className="flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/30 bg-amber-950/40 w-fit">
                    <Haze className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
                    <span className="text-[11px] font-black uppercase tracking-wider text-amber-300">{advisoryLabel}</span>
                    {advisoryValue && <span className="text-[11px] font-bold normal-case tracking-normal text-amber-200/90">{advisoryValue}</span>}
                </div>
            )}

            {/* Màximes i Mínimes */}
            <div className="flex items-center gap-4 text-sm font-mono font-bold">
                <div className="flex items-center gap-1">
                    <ArrowUp className={`w-3.5 h-3.5 transition-colors duration-500 ${isValidMax ? 'text-rose-400' : 'text-slate-600'}`} />
                    <span className={`tabular-nums transition-colors duration-500 ${isValidMax ? 'text-white' : 'text-slate-400'}`}>
                        {safeVal(max)}°
                    </span>
                </div>
                
                {/* Divisor òptic */}
                <div className={`w-px h-3 transition-colors duration-500 ${isValidMax || isValidMin ? 'bg-white/10' : 'bg-slate-700/50'}`}></div>
                
                <div className="flex items-center gap-1">
                    <ArrowDown className={`w-3.5 h-3.5 transition-colors duration-500 ${isValidMin ? 'text-cyan-400' : 'text-slate-600'}`} />
                    <span className={`tabular-nums transition-colors duration-500 ${isValidMin ? 'text-white' : 'text-slate-400'}`}>
                        {safeVal(min)}°
                    </span>
                </div>
            </div>
        </div>
    </div>
  );
};