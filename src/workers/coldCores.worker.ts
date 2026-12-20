// src/workers/coldCores.worker.ts
// Busca els nuclis freds d'una zona de temperatura a 500 hPa fora del fil principal (utils/coldCores.ts): de lluny,
// la graella és de mig món i el suavitzat i la cerca encallarien el mapa uns quants centenars de mil·lisegons als
// mòbils lents. En surten pocs punts, que tornen tal qual.
import { buildColdCores, type ColdCoreCollection } from '../utils/coldCores';
import type { Bounds, IsobarGrid } from '../utils/isobars';

export interface ColdCoreJob {
  id: number;
  grid: IsobarGrid;
  /** Zona on poden ser els nuclis (la que es mira, sense el marge de lectura). */
  inner: Bounds;
}

export type ColdCoreResult =
  | { id: number; ok: true; fc: ColdCoreCollection; ms: number }
  | { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<ColdCoreJob>) => {
  const { id, grid, inner } = e.data;
  const t0 = performance.now();
  try {
    const fc = buildColdCores(grid, inner);
    self.postMessage({ id, ok: true, fc, ms: Math.round(performance.now() - t0) } satisfies ColdCoreResult);
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error) } satisfies ColdCoreResult);
  }
};
