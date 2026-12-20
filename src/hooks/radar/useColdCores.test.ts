import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { buildColdCores, type ColdCoreCollection } from '../../utils/coldCores';
import type { ColdCoreJob } from '../../workers/coldCores.worker';
import type { WeatherUnit } from '../../utils/formatters';

// Biblioteca d'Open-Meteo de mentida: la graella de l'ECMWF 0,25° i un lector que torna una temperatura a 500 hPa
// d'hivern (-18 °C a 45° N, més freda cap al nord) amb un embossament de 12 °C més fred a (2° E, 46° N).
vi.mock('./openMeteoLayerLib', () => {
  const grid = { type: 'regular', nx: 1440, ny: 721, latMin: -90, lonMin: -180, dx: 0.25, dy: 0.25 };
  const readVariable = vi.fn(async (_url: string, _variable: string, ranges: { start: number; end: number }[]) => {
    const [rows, cols] = ranges;
    const nx = cols.end - cols.start;
    const ny = rows.end - rows.start;
    const values = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const lon = -180 + (cols.start + x) * 0.25;
        const lat = -90 + (rows.start + y) * 0.25;
        const dKm = Math.hypot((lon - 2) * 77, (lat - 46) * 111.2);
        values[y * nx + x] = -18 - 0.4 * (lat - 45) - 12 * Math.exp(-(dKm * dKm) / (2 * 400 * 400));
      }
    }
    return { values, directions: undefined };
  });
  const getRanges = (_g: unknown, [w, s, e, n]: number[]) => [
    { start: Math.max(0, Math.floor((s + 90) / 0.25) - 1), end: Math.min(721, Math.ceil((n + 90) / 0.25) + 1) },
    { start: Math.max(0, Math.floor((w + 180) / 0.25) - 1), end: Math.min(1440, Math.ceil((e + 180) / 0.25) + 1) }
  ];
  return {
    domainOptions: [{ value: 'ecmwf_ifs025', grid }],
    appOmProtocolSettings: {},
    getProtocolInstance: () => ({ omFileReader: { readVariable } }),
    getRanges
  };
});

const RUN = '2026-12-20T00:00:00Z';
const VALID = ['2026-12-20T09:00:00Z', '2026-12-20T12:00:00Z', '2026-12-20T15:00:00Z'];
const at = (iso: string) => Date.parse(iso) / 1000;

// Worker de mentida: el mateix càlcul, un torn més tard.
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  postMessage(job: ColdCoreJob) {
    setTimeout(() => {
      const fc = buildColdCores(job.grid, job.inner);
      this.onmessage?.({ data: { id: job.id, ok: true, fc, ms: 0 } } as MessageEvent);
    }, 0);
  }
  terminate() {}
}

// Mapa de mentida: l'ordre de les capes, les fonts i els moviments (vista de 20°×10° al zoom 5).
class FakeMap {
  style = {};
  layers: { id: string; paint: Record<string, unknown>; layout: Record<string, unknown> }[] =
    ['z-index-radar', 'layer-labels'].map((id) => ({ id, paint: {}, layout: {} }));
  sources = new Map<string, { data: ColdCoreCollection; setData: (d: ColdCoreCollection) => void }>();
  handlers: Record<string, (() => void)[]> = {};
  zoom = 5;
  center: [number, number] = [2, 46];
  setDataCalls = 0;
  on(ev: string, cb: () => void) { (this.handlers[ev] ||= []).push(cb); }
  off(ev: string, cb: () => void) { this.handlers[ev] = (this.handlers[ev] || []).filter((h) => h !== cb); }
  moveTo(lon: number, lat: number, zoom = this.zoom) {
    this.center = [lon, lat];
    this.zoom = zoom;
    (this.handlers.moveend || []).forEach((h) => h());
  }
  getZoom() { return this.zoom; }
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
  addSource(id: string, spec: { data: ColdCoreCollection }) {
    const src = { data: spec.data, setData: (d: ColdCoreCollection) => { src.data = d; this.setDataCalls++; } };
    this.sources.set(id, src);
  }
  getSource(id: string) { return this.sources.get(id); }
  removeSource(id: string) { this.sources.delete(id); }
  setLayoutProperty(id: string, k: string, v: unknown) { const l = this.getLayer(id); if (l) l.layout[k] = v; }
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ reference_time: RUN, valid_times: VALID }), { status: 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup(initial: { styleReady?: boolean; withIsobars?: boolean; enabled?: boolean } = {}) {
  const { useColdCores } = await import('./useColdCores');
  const lib = await import('./openMeteoLayerLib');
  const reads = lib.getProtocolInstance({} as never).omFileReader.readVariable as unknown as ReturnType<typeof vi.fn>;
  reads.mockClear();
  const map = new FakeMap();
  if (initial.withIsobars) map.layers.push({ id: 'isobars-centres', paint: {}, layout: {} });
  const mapRef = { current: map as never };
  const styleReadyRef = { current: initial.styleReady ?? true };
  const props = { frame: at('2026-12-20T12:20:00Z') as number | null, enabled: initial.enabled ?? true, unit: 'C' as WeatherUnit };
  const hook = renderHook(
    (p: typeof props) => useColdCores({ mapRef, styleReadyRef, webglKey: 0, enabled: p.enabled, frameTimestamp: p.frame, unit: p.unit }),
    { initialProps: props }
  );
  return { hook, map, reads, props, styleReadyRef };
}

const ids = (map: FakeMap) => map.layers.map((l) => l.id);
const until = (assertion: () => void) => waitFor(assertion, { timeout: 15000 });

describe('useColdCores', () => {
  it("llegeix la temperatura a 500 hPa de la zona, a l'hora del model més propera, i posa el nucli al capdamunt", async () => {
    const { map, reads } = await setup();
    await until(() => expect(map.getSource('cold-cores-src')).toBeDefined());
    expect(ids(map)).toEqual(['z-index-radar', 'layer-labels', 'cold-cores-label']);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0][0]).toMatch(/\/ecmwf_ifs025\/2026\/12\/20\/0000Z\/2026-12-20T1200\.om$/);
    expect(reads.mock.calls[0][1]).toBe('temperature_500hPa');
    const { features } = map.getSource('cold-cores-src')!.data;
    expect(features).toHaveLength(1);
    expect(features[0].properties.value).toBe(-30);
    const label = map.getLayer('cold-cores-label')!;
    expect(JSON.stringify(label.layout['text-field'])).toContain('"concat",["to-string",["get","value"]],"°"');
    expect(label.layout['text-variable-anchor']).toEqual(['center', 'top', 'bottom', 'left', 'right']);
  });

  it('amb les isobares, just a sota de les seves lletres: si xoquen, guanya la B', async () => {
    const { map } = await setup({ withIsobars: true });
    await until(() => expect(map.getSource('cold-cores-src')).toBeDefined());
    expect(ids(map)).toEqual(['z-index-radar', 'layer-labels', 'cold-cores-label', 'isobars-centres']);
  });

  it("en °F, amb la conversió; l'animació entre dues hores no torna a llegir; fora del mapa en apagar-la", async () => {
    const { hook, map, reads, props } = await setup();
    await until(() => expect(map.getSource('cold-cores-src')).toBeDefined());
    const noon = map.getSource('cold-cores-src')!.data;

    hook.rerender({ ...props, unit: 'F' });
    expect(JSON.stringify(map.getLayer('cold-cores-label')!.layout['text-field'])).toContain('["round",["+",["*",["get","value"],1.8],32]]');

    hook.rerender({ ...props, frame: at('2026-12-20T13:40:00Z') });
    await until(() => expect(reads).toHaveBeenCalledTimes(2));
    expect(reads.mock.calls[1][0]).toMatch(/T1500\.om$/);
    await until(() => expect(map.getSource('cold-cores-src')!.data).not.toBe(noon));
    hook.rerender({ ...props, frame: at('2026-12-20T12:10:00Z') });
    await until(() => expect(map.getSource('cold-cores-src')!.data).toBe(noon));
    expect(reads).toHaveBeenCalledTimes(2);

    // Moure's una mica no torna a buscar; sortir de la zona, sí.
    act(() => map.moveTo(3, 46.5));
    expect(reads).toHaveBeenCalledTimes(2);
    act(() => map.moveTo(30, 46));
    await until(() => expect(reads).toHaveBeenCalledTimes(3));

    hook.rerender({ ...props, enabled: false });
    expect(ids(map)).toEqual(['z-index-radar', 'layer-labels']);
    expect(map.getSource('cold-cores-src')).toBeUndefined();
  });

  it("si l'estil del mapa encara no és a punt, s'hi posa quan el mapa queda quiet", async () => {
    const { map, styleReadyRef } = await setup({ styleReady: false });
    await until(() => expect(map.handlers.idle?.length).toBe(1));
    expect(map.getSource('cold-cores-src')).toBeUndefined();
    styleReadyRef.current = true;
    act(() => map.handlers.idle.forEach((h) => h()));
    expect(map.getSource('cold-cores-src')).toBeDefined();
    expect(map.handlers.idle).toEqual([]);
  });

  it('apagada (temperatura en superfície o un altre fons), no llegeix res', async () => {
    const { map, reads } = await setup({ enabled: false });
    await new Promise((r) => setTimeout(r, 50));
    expect(map.getSource('cold-cores-src')).toBeUndefined();
    expect(reads).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
