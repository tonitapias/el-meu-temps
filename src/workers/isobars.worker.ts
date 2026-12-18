// src/workers/isobars.worker.ts
// Traça les isobares d'una zona fora del fil principal: suavitzat, línies, arrodoniment i centres d'altes i baixes
// (utils/isobars.ts). Torna un Blob amb el GeoJSON: el fil principal només en fa un enllaç (blob:) i el worker de
// Mapbox el llegeix i el trosseja pel seu compte, de manera que l'objecte (milers de punts) no passa mai pel fil
// principal.
import { buildIsobars, type Bounds, type IsobarGrid, type IsobarStep } from '../utils/isobars';

export interface IsobarJob {
  id: number;
  grid: IsobarGrid;
  step: IsobarStep;
  iterations: number;
  /** Zona on poden ser els centres d'altes i baixes. */
  inner: Bounds;
  /** Factor a les unitats del dibuix (de metres a decàmetres, al 500 hPa). */
  scale: number;
}

export type IsobarResult =
  | { id: number; ok: true; blob: Blob; features: number; ms: number }
  | { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<IsobarJob>) => {
  const { id, grid, step, iterations, inner, scale } = e.data;
  const t0 = performance.now();
  try {
    if (scale !== 1) {
      const v = grid.values;
      for (let i = 0; i < v.length; i++) v[i] *= scale;
    }
    const fc = buildIsobars(grid, { step, iterations, centres: true, inner });
    const blob = new Blob([JSON.stringify(fc)], { type: 'application/json' });
    self.postMessage({ id, ok: true, blob, features: fc.features.length, ms: Math.round(performance.now() - t0) } satisfies IsobarResult);
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error) } satisfies IsobarResult);
  }
};
