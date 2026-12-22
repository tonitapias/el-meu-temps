import { useEffect, useRef, useState } from 'react';
import * as z from 'zod/mini';
import { fetchSatProxy, recheckSatProxy } from '../../services/satProxyBase';
import {
  AirmassLatestSchema,
  type AirmassLatest,
  GibsTimelineSchema,
  HdTimelineSchema,
  LightningLatestSchema,
  type GibsAgency,
  type GibsTimeline,
  type HdTimeline,
  type LightningLatest
} from '../../utils/radarPhysics';

// Franges pròpies d'una capa del worker: el worker diu quina és l'última
// imatge publicada (/hd/meteosat/latest per a Meteosat (Núvols · HD),
// /hd/goes/latest i /hd/himawari/latest per a GOES i Himawari,
// /lightning/latest per als llamps; desat 60 s a l'edge). useRadarAnimation
// hi alinea cada fotograma de radar (computeMeteosatSlot, computeGibsSlot,
// computeLightningSlots).
export interface SlotTimelineState<T> {
  // 'pending': encara no se sap la franja; les capes s'esperen (uns
  // 0,1–0,3 s) en lloc de baixar tessel·les que s'haurien de llençar.
  // 'failed': sense /latest, hora calculada (ara − 30 min).
  status: 'idle' | 'pending' | 'ready' | 'failed';
  timeline: T | null;
  // Rellotge de l'hora calculada: fix entre refrescos perquè els fotogrames
  // d'un mateix bucle no canviïn de franja.
  nowSec: number;
}
export type HdTimelineState = SlotTimelineState<HdTimeline>;
export type LightningTimelineState = SlotTimelineState<LightningLatest>;
export type GibsTimelineState = SlotTimelineState<GibsTimeline>;
export type AirmassTimelineState = SlotTimelineState<AirmassLatest>;

// La resposta porta `Cache-Control: max-age=60`: obrir i tancar el radar en
// menys d'un minut surt de la memòria cau HTTP del navegador. Rutes del worker
// de satèl·lit, a l'adreça que respongui (vegeu services/satProxyBase.ts).
const HD_LATEST_PATH = '/hd/meteosat/latest';
const LIGHTNING_LATEST_PATH = '/lightning/latest';
const AMERICAS_LIGHTNING_LATEST_PATH = '/lightning/americas/latest';
const AIRMASS_LATEST_PATH = '/airmass/latest';
const FETCH_TIMEOUT_MS = 3000;
const REFRESH_MS = 5 * 60 * 1000;

type Loaded<T> = { ok: true; value: T } | { ok: false };

async function loadLatest<T>(path: string, schema: z.ZodMiniType<T>): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetchSatProxy(path, FETCH_TIMEOUT_MS);
  } catch (err: unknown) {
    // Sense resposta (xarxa o temps esgotat): amb el radar obert, potser les
    // capes ja creades han de passar a l'altra adreça. Es torna a triar ara,
    // no al refresc següent (5 min).
    console.warn(`[Network] Fallada contactant ${path}, hora calculada:`, err);
    recheckSatProxy();
    return { ok: false };
  }
  try {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) {
      console.error(`[Zod Validation Error] ${path} ha canviat el format:`, z.formatError(parsed.error));
      return { ok: false };
    }
    return { ok: true, value: parsed.data };
  } catch (err: unknown) {
    console.warn(`[Network] Resposta no vàlida de ${path}, hora calculada:`, err);
    return { ok: false };
  }
}

function useSlotTimeline<T>(enabled: boolean, path: string, schema: z.ZodMiniType<T>) {
  const timelineRef = useRef<SlotTimelineState<T>>({ status: 'idle', timeline: null, nowSec: 0 });
  const [version, setVersion] = useState(0);
  // La mateixa informació, per a qui decideix coses en renderitzar (useCloudSatellite).
  const [state, setState] = useState<SlotTimelineState<T>>({ status: 'idle', timeline: null, nowSec: 0 });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    if (timelineRef.current.status === 'idle') timelineRef.current = { ...timelineRef.current, status: 'pending' };

    const update = async () => {
      const loaded = await loadLatest(path, schema);
      if (cancelled) return;
      const prev = timelineRef.current;
      // Sense canvis (mateixa resposta): no es torna a calcular res.
      if (loaded.ok && prev.status === 'ready' && JSON.stringify(prev.timeline) === JSON.stringify(loaded.value)) return;
      timelineRef.current = loaded.ok
        ? { status: 'ready', timeline: loaded.value, nowSec: Math.floor(Date.now() / 1000) }
        : { status: 'failed', timeline: null, nowSec: Math.floor(Date.now() / 1000) };
      setState(timelineRef.current);
      setVersion((v) => v + 1);
    };

    void update();
    const id = setInterval(() => { void update(); }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [enabled, path, schema]);

  return { timelineRef, version, state };
}

export function useHdTimeline(enabled: boolean) {
  return useSlotTimeline<HdTimeline>(enabled, HD_LATEST_PATH, HdTimelineSchema);
}

export function useGibsTimeline(agency: GibsAgency, enabled: boolean) {
  return useSlotTimeline<GibsTimeline>(enabled, `/hd/${agency}/latest`, GibsTimelineSchema);
}

export function useLightningTimeline(enabled: boolean) {
  return useSlotTimeline<LightningLatest>(enabled, LIGHTNING_LATEST_PATH, LightningLatestSchema);
}

// Aire fred en alçada (Airmass): franja més nova de MSG i del mosaic global.
export function useAirmassTimeline(enabled: boolean) {
  return useSlotTimeline<AirmassLatest>(enabled, AIRMASS_LATEST_PATH, AirmassLatestSchema);
}

// Llamps d'Amèrica (nowCOAST): mateix format que /lightning/latest.
export function useAmericasLightningTimeline(enabled: boolean) {
  return useSlotTimeline<LightningLatest>(enabled, AMERICAS_LIGHTNING_LATEST_PATH, LightningLatestSchema);
}
