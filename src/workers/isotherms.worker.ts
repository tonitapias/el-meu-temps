// src/workers/isotherms.worker.ts
// Traça les isotermes d'una zona de temperatura a 850 hPa fora del fil principal (utils/isotherms.ts): de lluny, la
// graella és de mig món i el suavitzat encallaria el mapa als mòbils lents. En surten poques línies, que tornen tal
// qual.
import { buildIsotherms, type IsothermCollection } from '../utils/isotherms';
import type { IsobarGrid } from '../utils/isobars';

export interface IsothermJob {
  id: number;
  grid: IsobarGrid;
  /** Passades de Chaikin (segons el zoom). */
  iterations: number;
}

export type IsothermResult =
  | { id: number; ok: true; fc: IsothermCollection; ms: number }
  | { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<IsothermJob>) => {
  const { id, grid, iterations } = e.data;
  const t0 = performance.now();
  try {
    const fc = buildIsotherms(grid, iterations);
    self.postMessage({ id, ok: true, fc, ms: Math.round(performance.now() - t0) } satisfies IsothermResult);
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error) } satisfies IsothermResult);
  }
};
