// src/utils/omRangeFetch.ts
// Les capes que llegeixen fitxers .om d'Open-Meteo (temperatura en superfície, isobares i vent) demanen cada fitxer a
// trossos: desenes de peticions amb Range al mateix fitxer del dipòsit d'Amazon (HTTP/1.1, unes 190 ms cadascuna des
// d'aquí). Chrome posa en fila les peticions a un mateix URL que passen per la seva memòria cau HTTP, i n'hi anaven
// dues alhora en lloc de sis: amb 4G, la temperatura de Barcelona trigava 12 s a sortir i el vent 8 s. Sense la memòria
// cau HTTP (cache: 'no-store'), 6 s i 4 s (mesurat a producció el 20/12/2026). Els blocs ja llegits continuen a la
// memòria de la biblioteca (LruBlockCache de openMeteoLayerLib.ts) mentre l'app és oberta; el que es perd és trobar-los
// a la del navegador en tornar a obrir l'app, i cada passada del model ja és un fitxer nou.
// La biblioteca no deixa passar opcions al fetch: s'embolcalla el fetch global, només per a aquestes peticions.
import { SPATIAL_BASE } from './surfaceTemperature';

const hasRangeHeader = (headers: HeadersInit | undefined): boolean => {
  if (!headers) return false;
  if (headers instanceof Headers) return headers.has('Range');
  if (Array.isArray(headers)) return headers.some(([name]) => name.toLowerCase() === 'range');
  return Object.keys(headers).some((name) => name.toLowerCase() === 'range');
};

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

/** Una lectura a trossos d'un fitxer .om del dipòsit d'Open-Meteo, sense mode de memòria cau triat. */
export function isOmRangeRequest(input: RequestInfo | URL, init?: RequestInit): boolean {
  return urlOf(input).startsWith(`${SPATIAL_BASE}/`) && init?.cache === undefined && hasRangeHeader(init?.headers);
}

const installedOn = new WeakSet<object>();

/** Fa que les lectures a trossos dels .om d'Open-Meteo no passin per la memòria cau HTTP. Una sola vegada. */
export function installOmRangeFetch(target: { fetch: typeof fetch } = globalThis): void {
  if (installedOn.has(target) || typeof target.fetch !== 'function') return;
  installedOn.add(target);
  const original = target.fetch.bind(target);
  target.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    isOmRangeRequest(input, init) ? original(input, { ...init, cache: 'no-store' }) : original(input, init)) as typeof fetch;
}
