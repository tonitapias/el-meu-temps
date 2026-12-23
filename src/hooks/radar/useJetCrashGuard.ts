// src/hooks/radar/useJetCrashGuard.ts
// Quan un aparell no pot amb el jet, el navegador tanca la pàgina de cop i l'app no se n'assabenta. Per això ho apunta abans
// d'obrir-lo i ho esborra quan ja ha anat bé: si en tornar encara hi és, el mapa serà el lleuger (utils/lightMap.ts).
import { useEffect } from 'react';
import { clearJetOpening, isLightMap, markJetOpening } from '../../utils/lightMap';

/** Passada aquesta estona amb el jet obert, ha anat bé. Llarga: en un televisor, el mapa pot trigar a acabar de dibuixar-se. */
export const JET_SETTLED_MS = 30_000;

/** Cal cridar-lo després de useMapLifecycle: el mapa ha de llegir el que va quedar apuntat abans que això ho torni a escriure. */
export function useJetCrashGuard(jetOn: boolean) {
  useEffect(() => {
    if (!jetOn || isLightMap()) return;
    markJetOpening();
    // Tancar la pàgina, o deixar-la en segon pla (d'on el sistema la pot treure), no és una caiguda.
    const onHidden = () => { if (document.hidden) clearJetOpening(); };
    const timer = setTimeout(clearJetOpening, JET_SETTLED_MS);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', clearJetOpening);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', clearJetOpening);
      clearJetOpening();
    };
  }, [jetOn]);
}
