// src/utils/timeBarLabels.ts
// Quines etiquetes caben a la barra de temps del radar i del vent (radar/MapTimeBar.tsx), i on van.

export type TimeBarTone = 'plain' | 'active' | 'now' | 'projection';

export interface TimeBarLabel {
  text: string;
  /** On va, de 0 (esquerra) a 1 (dreta). */
  at: number;
  /** Centrada a `at`, que s'hi acabi o que hi comenci. */
  anchor: 'middle' | 'end' | 'start';
  tone: TimeBarTone;
}

export interface PlacedLabel extends TimeBarLabel { left: number; width: number }

// Lletra monoespaiada de 10 px: uns 6 px per caràcter a tots els sistemes.
const CHAR_PX = 6.1;
/** Entre una etiqueta que s'acaba o comença en una línia i la línia. */
const GAP_PX = 5;
/** Entre dues etiquetes. */
const BETWEEN_PX = 3;

export const labelWidth = (text: string): number => Math.ceil(text.length * CHAR_PX);

/** Per ordre de preferència: la que no hi cap, o que en trepitjaria una d'anterior, no surt. */
export function placeLabels(labels: ReadonlyArray<TimeBarLabel>, trackPx: number): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  for (const label of labels) {
    const width = labelWidth(label.text);
    if (width > trackPx) continue;
    const wanted = label.at * trackPx + (label.anchor === 'end' ? -width - GAP_PX : label.anchor === 'start' ? GAP_PX : -width / 2);
    const left = Math.max(0, Math.min(trackPx - width, wanted));
    // Una que s'ha d'acabar en un punt no es pot córrer a la dreta, ni una que hi comença a l'esquerra: passarien a l'altra
    // banda de la línia.
    if ((label.anchor === 'end' && left > wanted + 1) || (label.anchor === 'start' && left < wanted - 1)) continue;
    if (placed.some((p) => left < p.left + p.width + BETWEEN_PX && p.left < left + width + BETWEEN_PX)) continue;
    placed.push({ ...label, left, width });
  }
  return placed;
}
