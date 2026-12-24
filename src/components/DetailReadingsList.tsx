// src/components/DetailReadingsList.tsx
// «La resta»: les lectures del Detall que ara no surten del normal, una per fila (utils/detailRow.ts), amb el mateix
// llenguatge que els destacats d'Ara (HighlightsRow). Tocar una fila obre el mateix modal que la targeta sencera.
// A partir de 1280 px va al costat de les targetes i s'estira fins a la seva alçada, amb un límit per fila: al costat de
// moltes targetes destacades, les files no es separen fins a semblar buides.
// Sense blur, filtres ni animacions contínues (mòbils modestos).
import { useId, type CSSProperties } from 'react';
import { ChevronRight, Cloud, Droplets, Eye, Gauge, Leaf, Mountain, Sun, Wind, Zap } from 'lucide-react';
import type { DetailRow, DetailRowId } from '../utils/detailRow';
import { MATRIX_BG } from './widgets/widgetStyles';

const ICONS: Record<DetailRowId, typeof Gauge> = {
  wind: Wind,
  uv: Sun,
  visibility: Eye,
  aqi: Leaf,
  cloudLayers: Cloud,
  pressure: Gauge,
  dewPoint: Droplets,
  cape: Zap,
  snowLevel: Mountain,
};

export interface DetailListItem extends DetailRow {
  id: DetailRowId;
  /** L'etiqueta curta de la columna («Vent», «Aire»…). */
  label: string;
  /** El nom accessible, el mateix que el de la targeta sencera. */
  ariaLabel: string;
  onOpen: () => void;
}

/** L'alçada de la capçalera i la màxima de cada fila (px) quan la llista s'estira. */
const HEADER_PX = 42;
const MAX_ROW_PX = 92;

export function DetailReadingsList({ title, items }: { title: string; items: readonly DetailListItem[] }) {
  const titleId = useId();
  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby={titleId}
      style={{ '--list-max': `${HEADER_PX + items.length * MAX_ROW_PX}px` } as CSSProperties}
      className="relative overflow-hidden rounded-[1.25rem] border border-white/[0.08] bg-black/40 xl:flex xl:flex-col xl:max-h-[var(--list-max)]"
    >
      <div className={MATRIX_BG} aria-hidden="true" />
      <h3 id={titleId} className="relative z-10 border-b border-white/[0.08] px-3.5 py-3 font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.16em] text-slate-400">
        {title}
      </h3>
      <ul className="relative z-10 divide-y divide-white/[0.06] xl:flex xl:flex-1 xl:flex-col">
        {items.map(({ id, label, value, note, ariaLabel, onOpen }) => {
          const Icon = ICONS[id];
          return (
            <li key={id} className="xl:flex xl:flex-1">
              <button
                type="button"
                onClick={onOpen}
                aria-label={ariaLabel}
                className="w-full min-h-[46px] px-3.5 py-2 flex items-center gap-2.5 text-left cursor-pointer transition-colors hover:bg-white/[0.04] active:bg-white/[0.07] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400/60"
              >
                <Icon aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span className="w-[5.25rem] sm:w-[6.5rem] shrink-0 font-mono text-[10px] font-black uppercase tracking-[0.15em] text-slate-400">{label}</span>
                {/* La segona dada, a la dreta si hi cap; si no (320 px), a sota del valor. */}
                <span className="flex-1 min-w-0 flex flex-wrap items-baseline justify-between gap-x-2.5">
                  <span className="text-sm font-bold leading-snug text-slate-100">{value}</span>
                  {note && <span className="text-xs leading-snug text-slate-400">{note}</span>}
                </span>
                <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-slate-500" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
