// src/utils/detailLayout.ts
// Com es col·loquen al PC (≥ 1280 px) les targetes de «Destaca ara» i la llista de «La resta», sense deixar cap buit.
// Si les targetes fan una sola fila, la llista va al costat i arriba fins a baix. Si en fan més, les targetes creixerien
// mentre la llista perd files (fins a 1.500 px de buit a sota): llavors va tot a l'amplada sencera, en l'ordre del
// mòbil, amb les files de targetes sempre plenes.
import type { DetailWidgetId } from '../components/detailWidgetIds';

export interface DetailLayout {
  /** La llista, al costat de les targetes; si no, a sota. */
  listBeside: boolean;
  /** A la graella de dues columnes (tauleta, i PC amb la llista al costat): les targetes que ocupen tota la fila. */
  fullRow: DetailWidgetId[];
  /** Amb la llista a sota, el lloc de cada targeta al PC, en una graella de 12 columnes. Buit si va al costat. */
  placement: Partial<Record<DetailWidgetId, string>>;
}

/** Les targetes panoràmiques: necessiten el doble d'amplada que les altres. */
const WIDE: readonly DetailWidgetId[] = ['aqi', 'snowLevel'];

const QUARTER = 'xl:col-span-3';
const THIRD = 'xl:col-span-4';
const HALF = 'xl:col-span-6';
const FULL = 'xl:col-span-12';
/** Darrere de les altres: al mig, una panoràmica trencaria una fila de tres. */
const LAST = 'xl:order-last';

export const layoutDetailHighlights = (highlighted: readonly DetailWidgetId[]): DetailLayout => {
  const wide = highlighted.filter(id => WIDE.includes(id));
  const singles = highlighted.filter(id => !WIDE.includes(id));

  const fullRow = singles.length % 2 === 1 ? [...wide, singles[singles.length - 1]] : wide;
  if (wide.length + Math.ceil(singles.length / 2) <= 1) return { listBeside: true, fullRow, placement: {} };

  const placement: DetailLayout['placement'] = {};
  if (singles.length >= 3) {
    // Files pròpies: de quatre si en són quatre; si no, de tres (cinc: tres i dues). Les panoràmiques, a sota.
    singles.forEach((id, i) => {
      placement[id] = singles.length === 4 ? QUARTER : singles.length === 5 && i >= 3 ? HALF : THIRD;
    });
    wide.forEach(id => { placement[id] = `${wide.length === 2 ? HALF : FULL} ${LAST}`; });
  } else {
    // Una o dues omplen mitja fila al costat de la primera panoràmica; la segona, si hi és, va sola.
    singles.forEach(id => { placement[id] = singles.length === 1 ? HALF : QUARTER; });
    wide.forEach((id, i) => { placement[id] = i === 0 || singles.length === 0 ? HALF : `${FULL} ${LAST}`; });
  }
  return { listBeside: false, fullRow, placement };
};
