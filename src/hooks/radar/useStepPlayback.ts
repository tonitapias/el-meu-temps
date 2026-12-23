// src/hooks/radar/useStepPlayback.ts
import { useEffect, useRef } from 'react';

interface Params {
  playing: boolean;
  /** L'hora de la barra ja es veu al mapa. Mentre no, no s'avança. */
  isShown: boolean;
  /** Les línies de sobre (isobares, isotermes...), que surten d'un altre fitxer, encara es llegeixen. */
  linesBusy: boolean;
  atSec: number | null;
  /** Quant es veu cada hora, comptat des que ja es veu i no des que es demana. */
  stepMs: number;
  /** Quant s'esperen com a molt les línies, per si no arriben mai. */
  linesWaitMs: number;
  onNext: () => void;
}

/** Les línies, quan arriben, es deixen veure almenys aquesta estona. */
const LINES_SEEN_MS = 350;

/**
 * La reproducció d'una barra que ha de llegir cada hora (la temperatura a 6 dies i el satèl·lit de 24 h). Cada hora espera les seves
 * línies: si no, en passar a la següent se'n cancel·laria la lectura i no sortirien mai.
 */
export function useStepPlayback({ playing, isShown, linesBusy, atSec, stepMs, linesWaitMs, onNext }: Params): void {
  const shownRef = useRef<{ sec: number | null; at: number }>({ sec: null, at: 0 });
  useEffect(() => {
    if (!playing || !isShown) return;
    // El temps es compta des que l'hora es veu: que les línies arribin més tard no el torna a començar.
    const now = performance.now();
    if (shownRef.current.sec !== atSec) shownRef.current = { sec: atSec, at: now };
    const wait = stepMs + (linesBusy ? linesWaitMs : 0) - (now - shownRef.current.at);
    const timer = setTimeout(onNext, Math.max(LINES_SEEN_MS, wait));
    return () => clearTimeout(timer);
  }, [playing, isShown, linesBusy, atSec, stepMs, linesWaitMs, onNext]);
}
