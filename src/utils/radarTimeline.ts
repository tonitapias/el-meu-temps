// src/utils/radarTimeline.ts
// Línia temporal del radar: les imatges mesurades (unes dues hores, cada 10 min) i, a continuació, la projecció de fins a
// una hora que publica LibreWXR (radar.nowcast): la pluja que hi ha ara, moguda en la direcció que porta. No és una
// previsió d'un model: no en fa néixer de nova, i a partir de mitja hora també la dilueix. RainViewer no en té: la línia
// s'acaba a l'última imatge.
//
// Comprovat el 22-12-2026 a l'Europa occidental (pluja de 15 dBZ o més, zona que coincideix amb la que hi va haver
// després): +10 min, 63 %; +20, 51 %; +30, 45 %. Deixant la pluja on és: 62, 48 i 42 %.
import type * as z from 'zod/mini';
import type { RainViewerResponseSchema } from './radarPhysics';

type RadarData = z.infer<typeof RainViewerResponseSchema>;

/** Fins on arriba la projecció, comptat des de l'última imatge mesurada. */
export const PROJECTION_HORIZON_SEC = 3600;
/**
 * Fins quan l'última imatge és «ara». Les noves surten cada 10 min i arriben 1 o 2 min després. Més vella que això, la
 * barra diu quant fa, i no hi ha projecció: començaria en el passat.
 */
export const RADAR_FRESH_SEC = 15 * 60;

export interface RadarTimelineFrame {
  /** Hora de la imatge (segons Unix). */
  time: number;
  path: string;
  /** Projectada, no mesurada. */
  projected: boolean;
  /** Va al final de l'adreça de les tessel·les (projectionQuery); buit a les mesurades. */
  query: string;
}

export interface RadarTimeline {
  host: string;
  /** Per ordre: primer les mesurades i després les projectades. */
  frames: RadarTimelineFrame[];
  /** L'última mesurada («ara»); -1 si no n'hi ha cap. */
  nowIndex: number;
}

/**
 * La projecció d'una hora i la imatge mesurada que després la substitueix tenen la mateixa adreça a LibreWXR, i el
 * navegador en guarda la imatge 5 min: el radar podria ensenyar com a mesurada una projecció vella. Amb l'hora de la
 * imatge d'on surt, cada projecció té una adreça pròpia (el servidor no fa cas del paràmetre).
 */
export const projectionQuery = (lastMeasuredSec: number): string => `?p=${lastMeasuredSec}`;

/** Hora de l'última imatge mesurada; null si no n'hi ha cap. */
export function lastMeasuredSec(data: RadarData | null | undefined): number | null {
  let last: number | null = null;
  for (const f of data?.radar?.past ?? []) if (f.time !== null && (last === null || f.time > last)) last = f.time;
  return last;
}

export function buildRadarTimeline(data: RadarData, withProjection: boolean): RadarTimeline {
  const byTime = new Map<number, RadarTimelineFrame>();
  for (const f of data.radar?.past ?? []) {
    if (f.time !== null) byTime.set(f.time, { time: f.time, path: f.path, projected: false, query: '' });
  }
  const last = lastMeasuredSec(data);
  if (withProjection && last !== null) {
    const query = projectionQuery(last);
    for (const f of data.radar?.nowcast ?? []) {
      if (f.time !== null && f.time > last && f.time <= last + PROJECTION_HORIZON_SEC) {
        byTime.set(f.time, { time: f.time, path: f.path, projected: true, query });
      }
    }
  }
  const frames = [...byTime.values()].sort((a, b) => a.time - b.time);
  return { host: data.host, frames, nowIndex: last === null ? -1 : frames.findIndex((f) => f.time === last) };
}
