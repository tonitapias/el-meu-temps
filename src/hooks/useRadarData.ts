import { useState, useCallback, useEffect, useRef } from 'react';
import * as z from 'zod/mini';
import { RainViewerResponseSchema } from '../utils/radarPhysics';
import { fetchWithTimeout } from '../utils/networkUtils';
import { lastMeasuredSec, RADAR_FRESH_SEC } from '../utils/radarTimeline';
import {
  areLibreWxrTilesDown, isLibreWxrStuck, lonLatToTile, measureFrameChange, STUCK_CHECK_ZOOM
} from '../utils/radarSampling';

type RadarData = z.infer<typeof RainViewerResponseSchema>;

interface RadarSources {
  librewxr: RadarData | null;
  rainviewer: RadarData | null;
}

// Memòria global per evitar fetches duplicats si el component es desmunta/munta ràpid
let globalRadarCache: { data: RadarSources; freshUntil: number } | null = null;
let globalRadarFetchPromise: Promise<RadarSources> | null = null;
const CACHE_TTL = 5 * 60 * 1000; // 5 minuts
const FETCH_TIMEOUT_MS = 12000; // 12 segons de màxim d'espera (Timeout de Muntanya)
// Un fotograma nou cada 10 minuts. Una font endarrerida no fa demanar el manifest més d'un cop per minut.
const FRAME_INTERVAL_MS = 10 * 60 * 1000;
const MIN_CACHE_MS = 60 * 1000;

/**
 * Fins quan es pot fer servir un manifest desat: 5 minuts, però no més enllà de l'hora del fotograma següent
 * (l'últim + 10 min). Quan LibreWXR publica un fotograma, esborra el més antic en el mateix moment: el 17/11/2026,
 * el de les 09:40 va sortir de la llista a les 11:41:21 i les seves tessel·les ja donaven 404. Amb un manifest
 * d'abans, el radar demanava aquest fotograma (10-11 tessel·les 404 i el primer pas de l'animació sense pluja,
 * auditoria d'UX del 16/11/2026, B9) i ensenyava com a últim un fotograma que ja no ho era.
 */
export function manifestFreshUntil(data: RadarSources, fetchedAt: number): number {
  let until = fetchedAt + CACHE_TTL;
  for (const source of [data.librewxr, data.rainviewer]) {
    const newest = (source?.radar?.past ?? []).reduce((max, f) => (f.time != null && f.time > max ? f.time : max), 0);
    if (newest > 0) until = Math.min(until, newest * 1000 + FRAME_INTERVAL_MS);
  }
  return Math.max(until, fetchedAt + MIN_CACHE_MS);
}

/**
 * Actualitzant en segon pla: si aquesta vegada LibreWXR no ha respost, però la seva última imatge encara és d'ara, el mapa
 * es queda com està. Una fallada d'un moment no l'ha de fer saltar a RainViewer, amb una altra paleta i sense projecció.
 */
function keepsPrevious(next: RadarSources, previous: RadarSources | null, nowMs: number): boolean {
  if (!next.librewxr && !next.rainviewer) return true;
  const last = lastMeasuredSec(previous?.librewxr);
  return !next.librewxr && last !== null && nowMs / 1000 - last <= RADAR_FRESH_SEC;
}

// Es consulten els dos proveïdors en paral·lel (si LibreWXR no respon, no cal
// esperar el seu temps d'espera per demanar RainViewer), però el mapa en
// dibuixa UN de sol (vegeu useRadarSources): LibreWXR, que arriba a més llocs
// del món (Àfrica, Rússia, el Canadà, els oceans), i RainViewer només si
// LibreWXR no ha donat dades, les seves imatges no arriben o hi és encallat al lloc.
//
// CORRECCIÓ (2026-11-12, "l'animació es veu sobreposada"): abans RainViewer
// anava com a capa "prioritària" per sobre de LibreWXR a cada fotograma.
// RainViewer ja no fa cas de l'esquema de colors de l'URL (els esquemes 0 a 8
// donen la mateixa imatge byte a byte: la seva paleta "Universal Blue", amb
// la plugim beix i mig transparent) i les seves zones de pluja no coincideixen
// amb les de LibreWXR a la mateixa hora; totes dues juntes eren dues paletes i
// dues formes de pluja barrejades. Els avisos (useRadarRealityCheck,
// useRadarNowcastTiming) només mostregen LibreWXR.
const LIBREWXR_URL = 'https://api.librewxr.net/public/weather-maps.json';
const RAINVIEWER_URL = 'https://api.rainviewer.com/public/weather-maps.json';

async function fetchRadarSource(url: string): Promise<RadarData | null> {
  try {
    const response = await fetchWithTimeout(url, FETCH_TIMEOUT_MS);
    if (!response.ok) throw new Error(`HTTP ${response.status} en ${url}`);
    const rawData = await response.json();

    const parsed = RainViewerResponseSchema.safeParse(rawData);
    if (!parsed.success) {
      console.error(`[Zod Validation Error] L'API ${url} ha canviat el format:`, z.formatError(parsed.error));
      return null;
    }
    return parsed.data;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      console.warn(`[Network] Timeout contactant ${url} (possible entorn GSM dolent).`);
    } else {
      console.warn(`[Network] Fallada contactant ${url}:`, err);
    }
    return null;
  }
}

export function useRadarData() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [radarData, setRadarData] = useState<RadarData | null>(null);
  const [librewxrData, setLibrewxrData] = useState<RadarData | null>(null);
  const [rainviewerData, setRainviewerData] = useState<RadarData | null>(null);

  // El que ensenya aquest hook ara, per a les actualitzacions en segon pla (keepsPrevious).
  const shownRef = useRef<RadarSources | null>(null);

  // Ref de seguretat per evitar actualitzacions d'estat si el mapa es tanca abans d'acabar el fetch
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  /**
   * `silent`: amb el radar obert i una imatge a la vista, sense el vel de càrrega. Si no hi arriba res, es queda el que
   * hi havia (sense l'error a pantalla completa) i es torna a provar a la següent.
   */
  const fetchRadarData = useCallback(async (forceFetch = false, silent = false) => {
    if (!isMountedRef.current) return;
    if (!silent) setLoading(true);

    try {
      const now = Date.now();

      // Retornem memòria cau si és vàlida (vegeu manifestFreshUntil) i no s'ha forçat l'actualització
      if (!forceFetch && globalRadarCache && now < globalRadarCache.freshUntil) {
        const { librewxr, rainviewer } = globalRadarCache.data;
        if (silent && keepsPrevious(globalRadarCache.data, shownRef.current, now)) return;
        if (isMountedRef.current) {
          shownRef.current = globalRadarCache.data;
          setRadarData(librewxr ?? rainviewer);
          setLibrewxrData(librewxr);
          setRainviewerData(rainviewer);
          setError(!librewxr && !rainviewer);
          setLoading(false);
        }
        return;
      }

      // Control de condicions de cursa (evita 2 peticions simultànies)
      if (!globalRadarFetchPromise || forceFetch) {
        globalRadarFetchPromise = (async () => {
          const [librewxr, rainviewer] = await Promise.all([
            fetchRadarSource(LIBREWXR_URL),
            fetchRadarSource(RAINVIEWER_URL)
          ]);
          return { librewxr, rainviewer };
        })();
      }

      const data = await globalRadarFetchPromise;
      if (silent && keepsPrevious(data, shownRef.current, now)) return;
      globalRadarCache = { data, freshUntil: manifestFreshUntil(data, now) };

      if (isMountedRef.current) {
        shownRef.current = data;
        setRadarData(data.librewxr ?? data.rainviewer);
        setLibrewxrData(data.librewxr);
        setRainviewerData(data.rainviewer);
        setError(!data.librewxr && !data.rainviewer);
      }

    } catch (err: unknown) {
      console.error("[useRadarData] Error obtenint dades de radar:", err instanceof Error ? err.message : err);
      if (isMountedRef.current && !silent) {
        setError(true);
      }
    } finally {
      globalRadarFetchPromise = null;
      if (isMountedRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  return { loading, error, radarData, librewxrData, rainviewerData, fetchRadarData };
}

// Una sola comprovació per lloc i parella de línies temporals, compartida pel
// mapa i els dos avisos (el tauler la fa en carregar i el mapa la troba feta).
interface LibreWxrCheck {
  /** És encallat al lloc? null: les seves imatges no s'han pogut llegir (llavors ho diu `tilesDown`). */
  stuck: Promise<boolean | null>;
  /** Les seves imatges no arriben i les de RainViewer sí? null: no se sap. */
  tilesDown: Promise<boolean | null>;
}
const libreWxrChecks = new Map<string, LibreWxrCheck>();
const MAX_CHECKS = 8;
// L'última vegada que es va mirar, les imatges de LibreWXR no arribaven. Si continuen sense arribar, el mapa que s'obre
// ara posa RainViewer de seguida, sense esperar el segon intent.
let tilesWereDown = false;
const frameSpan = (d: RadarData | null) => {
  const past = d?.radar?.past;
  return past?.length ? `${past[0].time}-${past[past.length - 1].time}` : '-';
};

function checkLibreWxr(key: string, lw: RadarData, rv: RadarData | null, lat: number, lon: number): LibreWxrCheck {
  let check = libreWxrChecks.get(key);
  if (!check) {
    const stuck = Promise.all([measureFrameChange(lw, lat, lon), rv ? measureFrameChange(rv, lat, lon) : null])
      .then(([lwChange, rvChange]) => (lwChange ? isLibreWxrStuck(lwChange, rvChange) : null))
      .catch(() => false);
    const tilesDown = stuck
      .then((result) => (result !== null ? false : rv ? areLibreWxrTilesDown(lw, rv, lat, lon) : null))
      .catch(() => null)
      .then((down) => {
        // Al registre d'incidències (panell de depuració).
        if (down && !tilesWereDown) console.warn('[Radar] Les imatges de LibreWXR no arriben: la pluja és de RainViewer.');
        if (down !== null) tilesWereDown = down;
        return down;
      });
    check = { stuck, tilesDown };
    libreWxrChecks.set(key, check);
    if (libreWxrChecks.size > MAX_CHECKS) libreWxrChecks.delete(libreWxrChecks.keys().next().value as string);
  }
  return check;
}

/**
 * Quina font fa servir cada consumidor al lloc (lat, lon):
 * - `mapData`: l'única que dibuixa el mapa. LibreWXR; RainViewer si LibreWXR
 *   no ha donat dades, les seves imatges no arriben (areLibreWxrTilesDown) o
 *   hi és encallat (isLibreWxrStuck).
 * - `samplingData`: la que poden llegir els avisos. Només LibreWXR, i cap si
 *   és encallat (llegirien pluja antiga) o sense imatges.
 * Mentre no s'ha fet la primera comprovació, totes dues són null; després,
 * en arribar dades noves, es manté la decisió anterior fins que hi ha la nova
 * (sense parpelleig del mapa ni dels avisos).
 */
export function useRadarSources(lat?: number, lon?: number) {
  const { loading, error, radarData, librewxrData, rainviewerData, fetchRadarData } = useRadarData();
  const hasPoint = lat !== undefined && lon !== undefined;
  const tile = hasPoint ? lonLatToTile(lon, lat, STUCK_CHECK_ZOOM) : null;
  const key = librewxrData?.radar?.past?.length && tile
    ? `${tile.x}/${tile.y}|${frameSpan(librewxrData)}|${frameSpan(rainviewerData)}`
    : null;
  // LibreWXR no es pot fer servir al lloc: encallat o sense imatges. null: encara no s'ha mirat.
  const [unusable, setUnusable] = useState<boolean | null>(null);

  useEffect(() => {
    if (!key || !librewxrData || lat === undefined || lon === undefined) return;
    let cancelled = false;
    const check = checkLibreWxr(key, librewxrData, rainviewerData, lat, lon);
    void check.stuck.then(async (stuck) => {
      if (cancelled) return;
      if (stuck !== null) {
        setUnusable(stuck);
        return;
      }
      // Les imatges no han arribat: fins al segon intent, com estava (el mapa que s'acaba d'obrir, LibreWXR).
      setUnusable((previous) => previous ?? tilesWereDown);
      const down = await check.tilesDown;
      if (!cancelled && down !== null) setUnusable(down);
    });
    return () => { cancelled = true; };
  }, [key, librewxrData, rainviewerData, lat, lon]);

  const firstCheckPending = key !== null && unusable === null;
  const avoidLibreWxr = key !== null && unusable === true;
  const onRainViewer = avoidLibreWxr && !!rainviewerData?.radar?.past?.length;
  return {
    loading: loading || firstCheckPending,
    error,
    fetchRadarData,
    mapData: firstCheckPending ? null : onRainViewer ? rainviewerData : radarData,
    samplingData: firstCheckPending || avoidLibreWxr ? null : librewxrData,
  };
}
