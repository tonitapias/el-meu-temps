import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { buildIsobars, ISOBAR_COLORS, type IsobarCollection, type IsobarLevel, type IsobarLineFeature } from '../../utils/isobars';
import type { IsobarJob } from '../../workers/isobars.worker';

// Biblioteca d'Open-Meteo de mentida: la graella de l'ECMWF 0,25° i un lector que torna un camp que creix cap a
// l'est (1000 hPa a 0° de longitud, +2 hPa per grau).
vi.mock('./openMeteoLayerLib', () => {
  const grid = { type: 'regular', nx: 1440, ny: 721, latMin: -90, lonMin: -180, dx: 0.25, dy: 0.25 };
  const readVariable = vi.fn(async (_url: string, _variable: string, ranges: { start: number; end: number }[]) => {
    const [rows, cols] = ranges;
    const nx = cols.end - cols.start;
    const ny = rows.end - rows.start;
    const values = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) values[y * nx + x] = 1000 + 2 * (-180 + (cols.start + x) * 0.25) + 0.3 * y * 0.25;
    }
    return { values, directions: undefined };
  });
  const getRanges = (_g: unknown, [w, s, e, n]: number[]) => [
    { start: Math.max(0, Math.floor((s + 90) / 0.25) - 1), end: Math.min(721, Math.ceil((n + 90) / 0.25) + 1) },
    { start: Math.max(0, Math.floor((w + 180) / 0.25) - 1), end: Math.min(1440, Math.ceil((e + 180) / 0.25) + 1) }
  ];
  return {
    domainOptions: [{ value: 'ecmwf_ifs025', grid }],
    defaultOmProtocolSettings: {},
    getProtocolInstance: () => ({ omFileReader: { readVariable } }),
    getRanges
  };
});

const RUN = '2026-12-18T00:00:00Z';
const VALID = ['2026-12-18T09:00:00Z', '2026-12-18T12:00:00Z', '2026-12-18T15:00:00Z'];
const at = (iso: string) => Date.parse(iso) / 1000;

// JSON de cada Blob (el Blob de jsdom no té .text()).
const jsonOf = new WeakMap<Blob, string>();

// Worker de mentida: el mateix càlcul, fora del fil (un torn més tard).
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  postMessage(job: IsobarJob) {
    setTimeout(() => {
      if (job.scale !== 1) job.grid.values.forEach((v, i, a) => { a[i] = v * job.scale; });
      const fc = buildIsobars(job.grid, { step: job.step, iterations: job.iterations, centres: true, inner: job.inner });
      const json = JSON.stringify(fc);
      const blob = new Blob([json]);
      jsonOf.set(blob, json);
      this.onmessage?.({ data: { id: job.id, ok: true, blob, features: fc.features.length, ms: 0 } } as MessageEvent);
    }, 0);
  }
  terminate() {}
}

// Mapa de mentida: l'ordre de les capes, les fonts i els moviments (vista de 5°×2,5° al zoom 7).
class FakeMap {
  style = {};
  layers: { id: string; paint: Record<string, unknown>; layout: Record<string, unknown> }[] =
    ['z-index-radar', 'z-index-lightning', 'layer-labels'].map((id) => ({ id, paint: {}, layout: {} }));
  sources = new Map<string, { data: string; setData: (d: string) => void }>();
  handlers: Record<string, (() => void)[]> = {};
  zoom = 7;
  center: [number, number] = [2, 41.7];
  setDataCalls = 0;
  on(ev: string, cb: () => void) { (this.handlers[ev] ||= []).push(cb); }
  off(ev: string, cb: () => void) { this.handlers[ev] = (this.handlers[ev] || []).filter((h) => h !== cb); }
  moveTo(lon: number, lat: number, zoom = this.zoom) {
    this.center = [lon, lat];
    this.zoom = zoom;
    (this.handlers.moveend || []).forEach((h) => h());
  }
  getZoom() { return this.zoom; }
  setLayoutProperty(id: string, k: string, v: unknown) { const l = this.getLayer(id); if (l) l.layout[k] = v; }
  getBounds() {
    const half = 2.5 * 2 ** (7 - this.zoom);
    const [lon, lat] = this.center;
    return { getWest: () => lon - half, getEast: () => lon + half, getSouth: () => lat - half / 2, getNorth: () => lat + half / 2 };
  }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  addLayer(spec: { id: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> }, before?: string) {
    const idx = before ? this.layers.findIndex((l) => l.id === before) : -1;
    const l = { id: spec.id, paint: { ...(spec.paint || {}) }, layout: { ...(spec.layout || {}) } };
    if (idx >= 0) this.layers.splice(idx, 0, l); else this.layers.push(l);
  }
  removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
  addSource(id: string, spec: { data: string }) {
    const src = { data: spec.data, setData: (d: string) => { src.data = d; this.setDataCalls++; } };
    this.sources.set(id, src);
  }
  getSource(id: string) { return this.sources.get(id); }
  removeSource(id: string) { this.sources.delete(id); }
  setPaintProperty(id: string, k: string, v: unknown) { const l = this.getLayer(id); if (l) l.paint[k] = v; }
}

const blobs = new Map<string, Blob>();
let blobCount = 0;
const featuresOf = (url: string): IsobarCollection => JSON.parse(jsonOf.get(blobs.get(url)!)!);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules();
  blobs.clear();
  vi.stubGlobal('Worker', FakeWorker);
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ reference_time: RUN, valid_times: VALID }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = vi.fn((b: Blob) => { const u = `blob:isobars/${++blobCount}`; blobs.set(u, b); return u; });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const LETTERS = { high: 'A', low: 'B' };

async function setup(initial: { frame?: number | null; theme?: 'light' | 'dark'; enabled?: boolean; styleReady?: boolean } = {}) {
  const { useIsobars } = await import('./useIsobars');
  const lib = await import('./openMeteoLayerLib');
  const reads = (lib.getProtocolInstance({} as never).omFileReader.readVariable as unknown as ReturnType<typeof vi.fn>);
  reads.mockClear();
  const map = new FakeMap();
  const mapRef = { current: map as never };
  const styleReadyRef = { current: initial.styleReady ?? true };
  const props = { frame: at('2026-12-18T12:20:00Z') as number | null, theme: 'light' as 'light' | 'dark', enabled: true, letters: LETTERS, level: 'surface' as IsobarLevel };
  if (initial.frame !== undefined) props.frame = initial.frame;
  if (initial.theme) props.theme = initial.theme;
  if (initial.enabled !== undefined) props.enabled = initial.enabled;
  const hook = renderHook(
    (p: typeof props) => useIsobars({ mapRef, styleReadyRef, webglKey: 0, enabled: p.enabled, level: p.level, frameTimestamp: p.frame, theme: p.theme, letters: p.letters }),
    { initialProps: props }
  );
  return { hook, map, reads, props, styleReadyRef };
}

const ids = (map: FakeMap) => map.layers.map((l) => l.id);
const linesOf = (fc: IsobarCollection) => fc.features.filter((f): f is IsobarLineFeature => f.geometry.type === 'LineString');
// Marge ample: amb la suite sencera la màquina va carregada i la cadena (lector, worker) triga més d'1 s.
const until = (assertion: () => void) => waitFor(assertion, { timeout: 15000 });

describe('useIsobars', () => {
  it("traça la zona que es veu i posa tres capes entre el radar i els llamps, a l'hora del model més propera", async () => {
    const { hook, map, reads } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));

    expect(ids(map)).toEqual(['z-index-radar', 'isobars-halo', 'isobars-line', 'isobars-label', 'z-index-lightning', 'layer-labels', 'isobars-centres']);
    expect(hook.result.current.validSec).toBe(at('2026-12-18T12:00:00Z'));
    expect(hook.result.current.step).toBe(1);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0][0]).toMatch(/\/ecmwf_ifs025\/2026\/12\/18\/0000Z\/2026-12-18T1200\.om$/);
    expect(reads.mock.calls[0][1]).toBe('pressure_msl');

    // Al zoom 7 es traça cada 1 hPa: hi ha línies de totes tres classes, en longitud i latitud dins la zona llegida.
    const fc = featuresOf(map.getSource('isobars-src')!.data);
    expect(new Set(linesOf(fc).map((f) => f.properties.k))).toEqual(new Set([1, 2, 4]));
    const lons = linesOf(fc).flatMap((f) => f.geometry.coordinates.map(([lon]) => lon));
    expect(Math.min(...lons)).toBeGreaterThan(-5);
    expect(Math.max(...lons)).toBeLessThan(9);
    // Camp de 1000 + 2·lon: la de 1004 hPa passa per 2° E.
    const l1004 = linesOf(fc).find((f) => f.properties.value === 1004)!;
    expect(l1004.properties).toEqual({ value: 1004, k: 4, major: false });
  });

  it("moure's poc no torna a llegir; sortir de la zona o acostar-s'hi molt, sí (i es continua veient l'anterior)", async () => {
    const { hook, map, reads } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));

    act(() => map.moveTo(2.6, 41.9));
    expect(hook.result.current.state).toBe('ready');
    expect(reads).toHaveBeenCalledTimes(1);

    act(() => map.moveTo(8, 44));
    expect(hook.result.current.state).toBe('loading');
    expect(map.getSource('isobars-src')).toBeDefined();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    expect(reads).toHaveBeenCalledTimes(2);

    act(() => map.moveTo(8, 44, 8.6));
    await until(() => expect(reads).toHaveBeenCalledTimes(3));
    await until(() => expect(hook.result.current.state).toBe('ready'));
  });

  it("de lluny, cada 4 hPa; l'interval de la llegenda segueix el zoom", async () => {
    const { hook, map } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    act(() => map.moveTo(2, 41.7, 4));
    await until(() => expect(hook.result.current.state).toBe('ready'));
    expect(hook.result.current.step).toBe(4);
    const fc = featuresOf(map.getSource('isobars-src')!.data);
    expect(linesOf(fc).every((f) => f.properties.value % 4 === 0)).toBe(true);
    act(() => map.moveTo(2, 41.7, 6.2));
    expect(hook.result.current.step).toBe(2);
  });

  it("l'animació va i ve entre dues hores del model: la segona vegada no es torna a llegir", async () => {
    const { hook, map, reads, props } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    const noon = map.getSource('isobars-src')!.data;

    hook.rerender({ ...props, frame: at('2026-12-18T13:40:00Z') });
    await until(() => expect(hook.result.current.validSec).toBe(at('2026-12-18T15:00:00Z')));
    expect(reads).toHaveBeenCalledTimes(2);
    expect(reads.mock.calls[1][0]).toMatch(/T1500\.om$/);

    hook.rerender({ ...props, frame: at('2026-12-18T12:10:00Z') });
    await until(() => expect(hook.result.current.validSec).toBe(at('2026-12-18T12:00:00Z')));
    expect(map.getSource('isobars-src')!.data).toBe(noon);
    expect(reads).toHaveBeenCalledTimes(2);
    // Un fotograma de la mateixa hora del model no toca res.
    const calls = map.setDataCalls;
    hook.rerender({ ...props, frame: at('2026-12-18T12:30:00Z') });
    expect(map.setDataCalls).toBe(calls);
  });

  it('colors segons el fons, i fora del mapa en apagar-la', async () => {
    const { hook, map, props } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    expect(map.getLayer('isobars-line')!.paint['line-color']).toBe(ISOBAR_COLORS.light.line);

    hook.rerender({ ...props, theme: 'dark' });
    await until(() => expect(map.getLayer('isobars-line')!.paint['line-color']).toBe(ISOBAR_COLORS.dark.line));
    expect(map.getLayer('isobars-label')!.paint['text-color']).toBe(ISOBAR_COLORS.dark.text);

    hook.rerender({ ...props, theme: 'dark', enabled: false });
    expect(hook.result.current.state).toBe('off');
    expect(ids(map)).toEqual(['z-index-radar', 'z-index-lightning', 'layer-labels']);
    expect(map.getSource('isobars-src')).toBeUndefined();

    // Tornar-la a encendre al mateix lloc no torna a llegir res.
    hook.rerender({ ...props, theme: 'dark', enabled: true });
    await until(() => expect(hook.result.current.state).toBe('ready'));
    expect(map.getLayer('isobars-line')!.paint['line-color']).toBe(ISOBAR_COLORS.dark.line);
  });

  it("si l'estil del mapa encara no és a punt, s'hi posen quan el mapa queda quiet", async () => {
    const { hook, map, styleReadyRef } = await setup({ styleReady: false });
    await until(() => expect(map.handlers.idle?.length).toBe(1));
    expect(map.getSource('isobars-src')).toBeUndefined();
    expect(hook.result.current.state).toBe('loading');
    styleReadyRef.current = true;
    act(() => map.handlers.idle.forEach((h) => h()));
    expect(hook.result.current.state).toBe('ready');
    expect(map.getSource('isobars-src')).toBeDefined();
    expect(map.handlers.idle).toEqual([]);
  });

  it("les altes i baixes van al capdamunt, amb les lletres de l'idioma i el color del fons", async () => {
    const { hook, map, props } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    const centres = map.getLayer('isobars-centres')!;
    expect(JSON.stringify(centres.layout['text-field'])).toContain('"H","A","B"');
    expect(centres.paint['text-color']).toEqual(['match', ['get', 'kind'], 'H', ISOBAR_COLORS.light.high, ISOBAR_COLORS.light.low]);
    // Les línies i els seus números només agafen línies; les lletres, només punts.
    expect(map.getLayer('isobars-line')).toBeDefined();

    hook.rerender({ ...props, theme: 'dark' });
    await until(() => expect(map.getLayer('isobars-centres')!.paint['text-color']).toEqual(['match', ['get', 'kind'], 'H', ISOBAR_COLORS.dark.high, ISOBAR_COLORS.dark.low]));

    hook.rerender({ ...props, theme: 'dark', letters: { high: 'H', low: 'L' } });
    await until(() => expect(JSON.stringify(map.getLayer('isobars-centres')!.layout['text-field'])).toContain('"H","H","L"'));
    hook.rerender({ ...props, theme: 'dark', enabled: false, letters: { high: 'H', low: 'L' } });
    expect(map.getLayer('isobars-centres')).toBeUndefined();
  });

  it('una baixa dins la vista surt com a punt amb la pressió central', async () => {
    const lib = await import('./openMeteoLayerLib');
    const reader = lib.getProtocolInstance({} as never).omFileReader.readVariable as unknown as ReturnType<typeof vi.fn>;
    // Baixa de 990 hPa a (2° E, 41,7° N), d'uns 150 km d'amplada, sobre un camp de 1012.
    reader.mockImplementationOnce(async (_u: string, _v: string, ranges: { start: number; end: number }[]) => {
      const [rows, cols] = ranges;
      const nx = cols.end - cols.start;
      const ny = rows.end - rows.start;
      const values = new Float32Array(nx * ny);
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const lon = -180 + (cols.start + x) * 0.25;
          const lat = -90 + (rows.start + y) * 0.25;
          const dKm = Math.hypot((lon - 2) * 83, (lat - 41.75) * 111.2);
          values[y * nx + x] = 1012 - 22 * Math.exp(-(dKm * dKm) / (2 * 150 * 150));
        }
      }
      return { values, directions: undefined };
    });
    const { hook, map } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    const fc = featuresOf(map.getSource('isobars-src')!.data);
    const points = fc.features.filter((f) => f.geometry.type === 'Point');
    expect(points).toHaveLength(1);
    expect(points[0].properties).toMatchObject({ kind: 'L', value: 990 });
  });

  it('en alçada llegeix el 500 hPa i el dibuixa en decàmetres; tornar a superfície no torna a llegir', async () => {
    const { hook, map, reads, props } = await setup();
    await until(() => expect(hook.result.current.state).toBe('ready'));
    expect(reads.mock.calls[reads.mock.calls.length - 1]?.[1]).toBe('pressure_msl');
    const surfaceData = map.getSource('isobars-src')!.data;

    hook.rerender({ ...props, level: 'upper' });
    expect(hook.result.current.state).toBe('loading');
    await until(() => expect(map.getSource('isobars-src')!.data).not.toBe(surfaceData));
    expect(reads.mock.calls[reads.mock.calls.length - 1]?.[1]).toBe('geopotential_height_500hPa');
    // El camp de mentida, ×0,1: unes 100 unitats (com 552 dam en un de real).
    const values = linesOf(featuresOf(map.getSource('isobars-src')!.data)).map((f) => f.properties.value);
    expect(values.length).toBeGreaterThan(0);
    expect(values.every((v) => v > 90 && v < 110)).toBe(true);
    await until(() => expect(hook.result.current.state).toBe('ready'));

    const n = reads.mock.calls.length;
    hook.rerender({ ...props, level: 'surface' });
    await until(() => expect(map.getSource('isobars-src')!.data).toBe(surfaceData));
    expect(reads.mock.calls.length).toBe(n);
  });

  it("si no es poden llegir les hores del model, l'estat és d'error", async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    const { hook, map } = await setup();
    await until(() => expect(hook.result.current.state).toBe('error'));
    expect(map.getSource('isobars-src')).toBeUndefined();
  });
});
