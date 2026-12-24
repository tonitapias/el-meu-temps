// src/utils/satelliteHistory.ts
// Les últimes 24 hores del satèl·lit al radar («Ara · 24 h»): amb quines capes n'hi ha, què es dibuixa al mapa i quines hores
// té la barra.
//
// El servidor de satèl·lit dona la imatge exacta de fa 24 h de Meteosat (IR, color i Masses d'aire), del mosaic, de GOES i
// d'Himawari (comprovat el 23/12/2026). La pluja del radar i els llamps, no: els seus servidors n'esborren les imatges al cap
// de dues i de cinc hores.
import {
  computeAirmassSlot, computeGibsSlot, computeMeteosatSlot, getCloudSource, HD_VARIANTS,
  type AirmassSource, type HdAgency, type HdVariant, type Overlays, type OverlayToggleKey
} from './radarPhysics';
import type { AirmassTimelineState, GibsTimelineState, HdTimelineState, SlotTimelineState } from '../hooks/radar/useHdTimeline';

export const SATELLITE_HISTORY_SEC = 24 * 3600;
/**
 * Cada quant hi ha una imatge a la barra. Els satèl·lits en fan una cada 10 o 15 min, però 24 h serien 144 imatges: d'hora en
 * hora són 25, d'entre 75 i 160 KB cada una en un mòbil (uns 2-4 MB per veure-les totes). El mosaic de Masses d'aire, cada 3 h,
 * que és quan surt.
 */
export const SATELLITE_HISTORY_STEP_SEC = 3600;

/** Les capes que amb les 24 h no es veuen: el servidor no en té les imatges de tan enrere. */
export const HISTORY_HIDDEN_LAYERS: readonly OverlayToggleKey[] = ['precip', 'lightning'];

/** El que es dibuixa amb les 24 h: tot el que té encès l'usuari, llevat d'aquestes. */
export const satelliteHistoryOverlays = (o: Overlays): Overlays =>
  ({ ...o, ...Object.fromEntries(HISTORY_HIDDEN_LAYERS.map((key) => [key, false])) });

/**
 * Amb els «Núvols» o les «Masses d'aire» de fons es pot mirar 24 h enrere. L'IR global només té 12 imatges: amb els núvols en
 * infraroig, les 24 h són les del satèl·lit HD que veu millor on mira el mapa (withCloudSatellite, a RadarMap).
 */
export const hasSatelliteHistory = (o: Overlays): boolean => {
  const source = getCloudSource(o);
  return source === 'airmass' ? !o.airmassSurface : source !== 'none';
};

/** Les mateixes capes sense cap satèl·lit: el que li queda a l'animació del radar quan el satèl·lit el porta la barra de 24 h. */
export const withoutSatellites = (o: Overlays): Overlays =>
  ({ ...o, satIR: false, hdMeteosat: false, hdGoes: false, hdHimawari: false, airmass: false });

/** Les imatges que es miren: de quin satèl·lit i de quin tipus, i l'última publicada (segons). */
export interface SatelliteTrack { agency: HdAgency | 'airmass'; variant: HdVariant; latest: number }

interface SatelliteTimelines {
  meteosat: HdTimelineState;
  goes: GibsTimelineState;
  himawari: GibsTimelineState;
  airmass: AirmassTimelineState;
}
const isKnown = (s: SlotTimelineState<unknown>) => s.status === 'ready' || s.status === 'failed';

/** El satèl·lit de les capes que es dibuixen, o null si no en tenen o encara no se sap quina és l'última imatge. */
export function satelliteTrackOf(o: Overlays, timelines: SatelliteTimelines, airmassSource: AirmassSource): SatelliteTrack | null {
  const agency = getCloudSource(o);
  if (!hasSatelliteHistory(o) || agency === 'none' || agency === 'global') return null;
  const state = timelines[agency];
  if (!isKnown(state)) return null;
  // La imatge que tocaria ara mateix: l'última publicada.
  const now = state.nowSec;
  const target = agency === 'airmass' ? computeAirmassSlot(now, timelines.airmass.timeline, now, airmassSource)
    : agency === 'meteosat' ? computeMeteosatSlot(now, timelines.meteosat.timeline, now, o.hdColour)
      : computeGibsSlot(now, timelines[agency].timeline, now, o.hdColour);
  return target && { agency, variant: target.variant, latest: target.slot };
}

/**
 * Hores de la barra, de la més antiga a l'última imatge: les en punt de les últimes 24 h i, al final, l'última publicada
 * («15:50»). La en punt de just abans no hi surt si queda a menys de mitja hora: seria gairebé la mateixa imatge.
 */
export function satelliteHistorySteps({ variant, latest }: Pick<SatelliteTrack, 'variant' | 'latest'>): number[] {
  const step = Math.max(SATELLITE_HISTORY_STEP_SEC, HD_VARIANTS[variant].cadenceSec);
  const steps: number[] = [];
  for (let t = Math.ceil((latest - SATELLITE_HISTORY_SEC) / step) * step; t <= latest - step / 2; t += step) steps.push(t);
  return [...steps, latest];
}

/** Al capdamunt de la columna, el sol a dalt de tot; de nit, un fil. */
const NIGHT_LEVEL = 0.14;
const NIGHT = '#33437a';
const TWILIGHT = '#c9764a';
const DAY = '#f0c04a';

/**
 * Columna de la barra a cada hora segons l'alçada del sol (graus) al mig del mapa: de nit, de dia o entre dues llums. És el que
 * canvia en una imatge de satèl·lit al llarg del dia, i ajuda a trobar-hi l'hora.
 */
export const daylightColumn = (sunAltitude: number): { level: number; color: string } => ({
  level: sunAltitude <= 0 ? NIGHT_LEVEL : NIGHT_LEVEL + (1 - NIGHT_LEVEL) * Math.sin((Math.min(90, sunAltitude) * Math.PI) / 180),
  color: sunAltitude < -6 ? NIGHT : sunAltitude < 6 ? TWILIGHT : DAY
});
