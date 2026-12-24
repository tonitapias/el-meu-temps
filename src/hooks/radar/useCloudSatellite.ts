// src/hooks/radar/useCloudSatellite.ts
// D'on surten els «Núvols» del radar. N'hi ha dues fonts, i l'usuari no n'ha de triar cap:
// - Meteosat, quan tot el que es veu al mapa és a la seva zona (Europa i l'Àfrica): píxels d'uns 2 km i una imatge cada
//   10 min. L'IR global fa quadres de 6 × 8 km sobre Catalunya, que al zoom del radar es veien, i és d'hora en hora.
// - L'IR global de LibreWXR a la resta del món, i també si Meteosat no hi és.
// Si l'IR global tampoc hi és, el satèl·lit HD més proper a on mira el mapa (GOES i Himawari inclosos), de reserva.
// També diu si l'IR global es dibuixa: amb els «Núvols» en color va a sota del satèl·lit triat, per a on no arriba.
import { useEffect, useState } from 'react';
import type * as z from 'zod/mini';
import {
  computeMeteosatSlot, getCloudSource, globalCloudTilePath, hdRoute, GLOBAL_CLOUDS_MAX_ZOOM, isMeteosatOnlyView,
  type HdAgency, type HdTimeline, type Overlays, type RainViewerResponseSchema
} from '../../utils/radarPhysics';
import { lonLatToTile } from '../../utils/radarSampling';
import { fetchSatProxy } from '../../services/satProxyBase';
import type { SlotTimelineState } from './useHdTimeline';

type RadarData = z.infer<typeof RainViewerResponseSchema>;

/** On mira el mapa, per triar la font dels núvols. */
export interface CloudView {
  /** Tot el que es veu és a la zona de Meteosat. */
  meteosatOnly: boolean;
  /** El satèl·lit HD que veu millor el centre (hdAgencyForPoint). */
  nearest: HdAgency;
}

// La imatge transparent del worker fa 68 bytes; una tessel·la de LibreWXR sense cap núvol (els pols), 2.199.
const EMPTY_TILE_MAX_BYTES = 200;
// El worker espera EUMETSAT fins a 9 s.
const TILE_TIMEOUT_MS = 10000;
// Una sola tessel·la lenta no vol dir que la font hagi caigut. Es torna a provar una vegada.
export const CLOUD_RECHECK_MS = 3000;
// L'IR global fa entre una hora i una hora i mitja: si l'última de Meteosat és més antiga, val més el global.
export const METEOSAT_CLOUDS_MAX_AGE_SEC = 90 * 60;

/** true: el worker no l'ha pogut portar de l'origen; false: hi és; null: no se sap (el worker no respon). */
async function isTileMissing(path: string, init?: RequestInit): Promise<boolean | null> {
  try {
    const response = await fetchSatProxy(path, TILE_TIMEOUT_MS, init);
    if (!response.ok) return null;
    return (await response.arrayBuffer()).byteLength < EMPTY_TILE_MAX_BYTES;
  } catch {
    return null;
  }
}

/**
 * Les tessel·les d'una font no arriben encara que en publiqui la llista (LibreWXR el 17-09-2026, més de dues hores): el
 * worker hi respon una imatge transparent d'1×1, i la capa quedava buida sense cap error. Es demana la del lloc de la
 * imatge més nova, la mateixa que demana el mapa en obrir-se: surt de la memòria cau del navegador.
 */
function useTilesMissing(tilePath: string | null, data: RadarData | null): boolean {
  // Es manté la decisió anterior fins que hi ha la nova: les dades es refresquen cada pocs minuts i els núvols no han
  // de canviar de font mentre es comprova.
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!tilePath) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void isTileMissing(tilePath).then((first) => {
      if (cancelled || first === null) return;
      if (!first) {
        setMissing(false);
        return;
      }
      timer = setTimeout(() => {
        // La transparent es desa 60 s al navegador: aquesta vegada, de la xarxa.
        void isTileMissing(tilePath, { cache: 'reload' }).then((second) => {
          if (!cancelled && second !== null) setMissing(second);
        });
      }, CLOUD_RECHECK_MS);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `data`: es torna a mirar cada vegada que s'actualitza el radar, encara que la imatge sigui la mateixa (la global és
    // d'hora en hora), per tornar a la font bona sense esperar la següent. Si va bé, ja és a la memòria cau.
  }, [tilePath, data]);

  return missing;
}

function useMeteosatDown(
  data: RadarData | null, lat: number, lon: number, meteosat: SlotTimelineState<HdTimeline>, colour: boolean, enabled: boolean
): boolean {
  const { status, timeline, nowSec } = meteosat;
  const newestFrame = (data?.radar?.past ?? []).reduce((max, f) => Math.max(max, f.time ?? 0), 0);
  const inZone = isMeteosatOnlyView([lon, lat, lon, lat], timeline?.layer);
  // Al mapa de lluny o en un altre continent, la del lloc no diu res de Meteosat.
  // La imatge més nova del que es dibuixa: l'IR o el GeoColour, cadascun amb la seva hora.
  const newest = timeline ? computeMeteosatSlot(Number.MAX_SAFE_INTEGER, timeline, nowSec, colour) : null;
  const tile = lonLatToTile(lon, lat, GLOBAL_CLOUDS_MAX_ZOOM);
  const tilesMissing = useTilesMissing(
    inZone && enabled && status === 'ready' && newest
      ? `/${hdRoute(newest.variant, 'meteosat')}/${newest.slot}/${tile.z}/${tile.x}/${tile.y}.png`
      : null, data);

  if (!enabled) return false;
  // Sense la llista d'EUMETSAT, l'hora és calculada i la imatge potser no existeix.
  if (status === 'failed') return true;
  if (!timeline || !newest) return false;
  if ((newest.variant === 'mtgColour' ? timeline.colour : timeline)?.source === 'computed') return true;
  // MSG, la reserva de MTG al worker, no arriba tan amunt.
  if (timeline.layer === 'msg' && !inZone && isMeteosatOnlyView([lon, lat, lon, lat])) return true;
  return tilesMissing || newestFrame - newest.slot > METEOSAT_CLOUDS_MAX_AGE_SEC;
}

function useGlobalCloudsDown(data: RadarData | null, lat: number, lon: number, enabled: boolean): boolean {
  // Sense cap imatge: les dades són de RainViewer (LibreWXR no respon o és encallat al lloc, useRadarSources), que ja no
  // té satèl·lit, o LibreWXR no n'ha publicat cap.
  const newest = (data?.satellite?.infrared ?? []).reduce<{ time: number; path: string } | null>(
    (best, f) => (f.time !== null && (!best || f.time > best.time) ? { time: f.time, path: f.path } : best), null);
  const tile = lonLatToTile(lon, lat, GLOBAL_CLOUDS_MAX_ZOOM);
  const tilesMissing = useTilesMissing(
    enabled && data && newest ? globalCloudTilePath(data.host, newest.path, `${tile.z}/${tile.x}/${tile.y}`) : null, data);
  return enabled && data !== null && (newest === null || tilesMissing);
}

interface UseCloudSatelliteProps {
  data: RadarData | null;
  lat: number;
  lon: number;
  /** Les capes que ha triat l'usuari (cap de núvols, al mapa de vent). */
  chosen: Overlays;
  view: CloudView;
  /** /hd/meteosat/latest (useHdTimeline). */
  meteosat: SlotTimelineState<HdTimeline>;
}

interface CloudImages {
  /** El satèl·lit que dibuixa els «Núvols» (withCloudSatellite, a radarPhysics); null: l'IR global. */
  satellite: HdAgency | null;
  /** L'IR global no es dibuixa: se'n veurien els quadres a sota de la imatge del satèl·lit. */
  withoutGlobal: boolean;
}

export function useCloudSatellite({ data, lat, lon, chosen, view, meteosat }: UseCloudSatelliteProps): CloudImages {
  const source = getCloudSource(chosen);
  const wanted = source === 'global';
  const hdMeteosat = source === 'meteosat';
  const meteosatDown = useMeteosatDown(data, lat, lon, meteosat, hdMeteosat && chosen.hdColour,
    view.meteosatOnly ? wanted || hdMeteosat : wanted && view.nearest === 'meteosat');
  const meteosatCovers = view.meteosatOnly && !meteosatDown;
  const onMeteosat = wanted && meteosatCovers;
  const globalDown = useGlobalCloudsDown(data, lat, lon, wanted && !onMeteosat);

  // Al registre d'incidències (panell de depuració).
  useEffect(() => {
    if (meteosatDown) console.warn("[Radar] Sense imatge de Meteosat: s'hi posa l'infraroig global de LibreWXR.");
  }, [meteosatDown]);
  useEffect(() => {
    if (globalDown) console.warn("[Radar] Sense núvols globals de LibreWXR: s'hi posa el satèl·lit HD més proper.");
  }, [globalDown]);

  const reserve = globalDown && !(view.nearest === 'meteosat' && meteosatDown) ? view.nearest : null;
  const satellite = onMeteosat ? 'meteosat' : reserve;
  return { satellite, withoutGlobal: satellite !== null || (hdMeteosat && meteosatCovers) };
}
