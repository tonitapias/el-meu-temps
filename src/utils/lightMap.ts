// src/utils/lightMap.ts
// Mapa lleuger, per als aparells que no poden amb el globus: pla, amb menys tessel·les guardades i partícules del vent menys fines.
//
// Per sota del zoom 6, Mapbox dibuixa el globus amb una textura de 4 MB per a cada tros de mapa que es veu. Amb la pantalla d'un
// Android TV (960 × 540 a 2x), passar del vent (z7) al jet (z3) pujava el pic de memòria gràfica de 260 a 434 MB; amb el
// mapa lleuger es queda en 236 (Chrome, 23/12/2026). En un televisor amb 1 o 2 GB per a tot, el navegador tancava la pàgina.
import { readStorage, removeStorage, writeStorage } from './safeStorage';

/** Fins a quants GB de memòria (navigator.deviceMemory, arrodonit pel navegador) el mapa és sempre el lleuger. */
const LOW_MEMORY_GB = 2;
/** El navegador ja va tancar la pàgina una vegada en obrir el jet: d'ara endavant, el mapa lleuger. */
const LIGHT_MAP_KEY = 'meteoai_light_map';
/** S'està obrint el jet. Si en crear un mapa encara hi és, la pàgina (o la gràfica) va caure a mig fer. */
const JET_OPENING_KEY = 'meteoai_jet_opening';

const hasLowMemory = (): boolean => {
  const gb = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof gb === 'number' && gb <= LOW_MEMORY_GB;
};

export const isLightMap = (): boolean => hasLowMemory() || readStorage(LIGHT_MAP_KEY) === '1';

/** En crear el mapa: si l'últim cop va caure obrint el jet, ho recorda. Diu si el mapa ha de ser el lleuger. */
export function settleLightMap(): boolean {
  if (readStorage(JET_OPENING_KEY) !== null) {
    removeStorage(JET_OPENING_KEY);
    writeStorage(LIGHT_MAP_KEY, '1');
  }
  return isLightMap();
}

export const markJetOpening = (): void => writeStorage(JET_OPENING_KEY, '1');
export const clearJetOpening = (): void => removeStorage(JET_OPENING_KEY);
