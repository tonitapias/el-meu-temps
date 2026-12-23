// src/utils/omRangeFetch.ts
// Les capes que llegeixen fitxers .om d'Open-Meteo (temperatura en superfície, isobares i vent) demanen cada fitxer a
// trossos: desenes de peticions amb Range al mateix fitxer del dipòsit d'Amazon (HTTP/1.1, unes 190 ms cadascuna des
// d'aquí). Chrome posa en fila les peticions a un mateix URL que passen per la seva memòria cau HTTP, i n'hi anaven
// dues alhora en lloc de sis: amb 4G, la temperatura de Barcelona trigava 12 s a sortir i el vent 8 s. Sense la memòria
// cau HTTP (cache: 'no-store'), 6 s i 4 s (mesurat a producció el 20/12/2026). Els blocs ja llegits continuen a la
// memòria de la biblioteca (LruBlockCache de openMeteoLayerLib.ts) mentre l'app és oberta; el que es perd és trobar-los
// a la del navegador en tornar a obrir l'app, i cada passada del model ja és un fitxer nou.
// La biblioteca no deixa passar opcions al fetch: s'embolcalla el fetch global, només per a aquestes peticions.
//
// També s'hi ajunten els trossos seguits del mateix fitxer que es demanen alhora. La biblioteca en fa una petició per bloc
// (8 KB), i amb sis connexions no en passen d'unes 30 per segon, per molt bona que sigui la xarxa: una hora de l'AROME HD
// amb mig domini a la vista (157 blocs, 1,2 MB) trigava 5,4 s; ajuntats són 12 peticions i 1,1 s, amb els mateixos bytes
// (mesurat el 23/12/2026).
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

/** Mida màxima d'una petició que ajunta trossos: amb més, un fitxer no aprofitaria les sis connexions. */
const MAX_JOINED_BYTES = 128 * 1024;

interface Part {
  input: RequestInfo | URL;
  init: RequestInit;
  start: number;
  /** Últim byte, inclòs (com a la capçalera Range). */
  end: number;
  resolve: (response: Response) => void;
  reject: (reason: unknown) => void;
}

const rangeOf = (headers: HeadersInit | undefined): { start: number; end: number } | null => {
  const m = /^bytes=(\d+)-(\d+)$/.exec(new Headers(headers).get('Range') ?? '');
  return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
};

const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('Aborted', 'AbortError');

/** Els trossos d'un fitxer, agrupats en tires seguides de com a molt MAX_JOINED_BYTES. */
export function joinRanges<T extends { start: number; end: number }>(parts: ReadonlyArray<T>): T[][] {
  const runs: T[][] = [];
  for (const part of [...parts].sort((a, b) => a.start - b.start)) {
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1].end + 1 === part.start && part.end - run[0].start < MAX_JOINED_BYTES) run.push(part);
    else runs.push([part]);
  }
  return runs;
}

/** Una sola petició per a uns quants trossos seguits. Cadascun rep la seva resposta, i pot cancel·lar-se sense els altres. */
function fetchJoined(original: typeof fetch, run: Part[]): void {
  const first = run[0].start;
  const controller = new AbortController();
  let waiting = run.length;
  const cleanups: Array<() => void> = [];
  // La petició es cancel·la quan ja no la vol ningú.
  const aborted = run.map((part) => new Promise<never>((_, reject) => {
    const signal = part.init.signal;
    if (!signal) return;
    const onAbort = () => {
      reject(abortReason(signal));
      waiting -= 1;
      if (waiting === 0) controller.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener('abort', onAbort));
  }));
  aborted.forEach((promise, i) => { promise.catch(run[i].reject); });
  const finish = () => cleanups.forEach((clean) => clean());

  original(run[0].input, {
    ...run[0].init,
    headers: { Range: `bytes=${first}-${run[run.length - 1].end}` },
    signal: controller.signal,
    cache: 'no-store'
  }).then((response) => {
    if (response.status !== 206) {
      finish();
      // Un error és el de tots (la biblioteca ja hi torna); si el servidor no fa cas del Range, cadascun pel seu compte.
      run.forEach((part) => {
        if (response.ok) original(part.input, { ...part.init, cache: 'no-store' }).then(part.resolve, part.reject);
        else part.resolve(new Response(null, { status: response.status }));
      });
      return;
    }
    const body = response.arrayBuffer();
    body.then(finish, finish);
    // Les capçaleres ja hi són: la resposta es dona ara i el cos arriba després, com en una petició normal.
    run.forEach((part, i) => part.resolve(new Response(new ReadableStream<Uint8Array>({
      async start(stream) {
        try {
          const bytes = await Promise.race([body, aborted[i]]);
          stream.enqueue(new Uint8Array(bytes, part.start - first, part.end - part.start + 1));
          stream.close();
        } catch (e) {
          stream.error(e);
        }
      }
    }), { status: 206 })));
  }).catch((e) => {
    finish();
    run.forEach((part) => part.reject(e));
  });
}

const installedOn = new WeakSet<object>();

/** Fa que les lectures a trossos dels .om d'Open-Meteo no passin per la memòria cau HTTP i vagin juntes. Una sola vegada. */
export function installOmRangeFetch(target: { fetch: typeof fetch } = globalThis): void {
  if (installedOn.has(target) || typeof target.fetch !== 'function') return;
  installedOn.add(target);
  const original = target.fetch.bind(target);
  // Els trossos demanats de cop, per fitxer: surten tots plegats al torn següent.
  const queued = new Map<string, Part[]>();
  const flush = (url: string) => {
    const parts = queued.get(url) ?? [];
    queued.delete(url);
    const wanted = parts.filter(({ init, reject }) => {
      if (init.signal?.aborted) reject(abortReason(init.signal));
      return !init.signal?.aborted;
    });
    for (const run of joinRanges(wanted)) {
      if (run.length > 1) fetchJoined(original, run);
      else original(run[0].input, { ...run[0].init, cache: 'no-store' }).then(run[0].resolve, run[0].reject);
    }
  };
  target.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!init || !isOmRangeRequest(input, init)) return original(input, init);
    const range = rangeOf(init.headers);
    if (!range) return original(input, { ...init, cache: 'no-store' });
    return new Promise<Response>((resolve, reject) => {
      const url = urlOf(input);
      const parts = queued.get(url);
      const part: Part = { input, init, ...range, resolve, reject };
      if (parts) parts.push(part);
      else {
        queued.set(url, [part]);
        setTimeout(() => flush(url), 0);
      }
    });
  }) as typeof fetch;
}
