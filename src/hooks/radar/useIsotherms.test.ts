import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { buildIsotherms, type IsothermCollection } from '../../utils/isotherms';
import type { IsothermJob } from '../../workers/isotherms.worker';
import type { WeatherUnit } from '../../utils/formatters';

// Biblioteca d'Open-Meteo de mentida: la graella de l'ECMWF 0,25° i un lector que torna una temperatura a 850 hPa
// d'hivern que baixa cap al nord: 0 °C a 47° N i -5 °C a 53° N.
vi.mock('./openMeteoLayerLib', () => {
  const grid = { type: 'regular', nx: 1440, ny: 721, latMin: -90, lonMin: -180, dx: 0.25, dy: 0.25 };
  const readVariable = vi.fn(async (_url: string, _variable: string, ranges: { start: number; end: number }[]) => {
    const [rows, cols] = ranges;
    const nx = cols.end - cols.start;
    const ny = rows.end - rows.start;
    const values = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const lat = -90 + (rows.start + y) * 0.25;
        values[y * nx + x] = 10 - (lat - 35) / 1.2;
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
  postMessage(job: IsothermJob) {
    setTimeout(() => {
      const fc = buildIsotherms(job.grid, job.iterations);
      this.onmessage?.({ data: { id: job.id, ok: true, fc, ms: 0 } } as MessageEvent);
    }, 0);
  }
  terminate() {}
}

// Mapa de mentida: l'ordre de les capes, les fonts i els moviments (vista de 20°×10° al zoom 5).
class FakeMap {
  style = {};
  layers: { id: string; paint: Record<string, unknown>; layout: Record<string, unknown> }[] =
    ['z-index-radar', 'z-index-lightning', 'layer-labels'].map((id) => ({ id, paint: {}, layout: {} }));
  sources = new Map<string, { data: IsothermCollection; setData: (d: IsothermCollection) => void }>();
  handlers: Record<string, (() => void)[]> = {};
  zoom = 5;
  center: [number, number] = [2, 46];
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
  addSource(id: string, spec: { data: IsothermCollection }) {
    const src = { data: spec.data, setData: (d: IsothermCollection) => { src.data = d; } };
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
  const { useIsotherms } = await import('./useIsotherms');
  const lib = await import('./openMeteoLayerLib');
  const reads = lib.getProtocolInstance({} as never).omFileReader.readVariable as unknown as ReturnType<typeof vi.fn>;
  reads.mockClear();
  const map = new FakeMap();
  // Les isobares van just sota els llamps: el vorell, la línia, els números i les lletres.
  if (initial.withIsobars) {
    map.layers.splice(1, 0, ...['isobars-halo', 'isobars-line', 'isobars-label', 'isobars-centres'].map((id) => ({ id, paint: {}, layout: {} })));
  }
  const mapRef = { current: map as never };
  const styleReadyRef = { current: initial.styleReady ?? true };
  const props = { frame: at('2026-12-20T12:20:00Z') as number | null, enabled: initial.enabled ?? true, unit: 'C' as WeatherUnit };
  const hook = renderHook(
    (p: typeof props) => useIsotherms({ mapRef, styleReadyRef, webglKey: 0, enabled: p.enabled, frameTimestamp: p.frame, unit: p.unit }),
    { initialProps: props }
  );
  return { hook, map, reads, props, styleReadyRef };
}

const ids = (map: FakeMap) => map.layers.map((l) => l.id);
const until = (assertion: () => void) => waitFor(assertion, { timeout: 15000 });

describe('useIsotherms', () => {
  it("llegeix la temperatura a 850 hPa de la zona, a l'hora del model més propera, i hi dibuixa les línies de 0 i -5 °C", async () => {
    const { map, reads } = await setup();
    await until(() => expect(map.getSource('isotherms-src')).toBeDefined());
    // Per sobre del radar i sota els llamps i els noms.
    expect(ids(map)).toEqual(['z-index-radar', 'isotherms-halo', 'isotherms-line', 'isotherms-label', 'z-index-lightning', 'layer-labels']);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0][0]).toMatch(/\/ecmwf_ifs025\/2026\/12\/20\/0000Z\/2026-12-20T1200\.om$/);
    expect(reads.mock.calls[0][1]).toBe('temperature_850hPa');
    const values = map.getSource('isotherms-src')!.data.features.map((f) => f.properties.value).sort((a, b) => a - b);
    expect(values).toEqual([-5, 0]);
    // A ratlles, perquè no es confonguin amb les isobares.
    expect(map.getLayer('isotherms-line')!.paint['line-dasharray']).toBeDefined();
    const label = map.getLayer('isotherms-label')!;
    expect(label.layout['symbol-placement']).toBe('line');
    expect(label.layout['text-field']).toEqual(['concat', ['to-string', ['get', 'value']], '°']);
  });

  it('amb les isobares, a sota seu: les isobares queden per sobre', async () => {
    const { map } = await setup({ withIsobars: true });
    await until(() => expect(map.getSource('isotherms-src')).toBeDefined());
    expect(ids(map)).toEqual([
      'z-index-radar', 'isotherms-halo', 'isotherms-line', 'isotherms-label',
      'isobars-halo', 'isobars-line', 'isobars-label', 'isobars-centres', 'z-index-lightning', 'layer-labels'
    ]);
  });

  it("en °F, amb la conversió; l'animació entre dues hores no torna a llegir; fora del mapa en apagar-la", async () => {
    const { hook, map, reads, props } = await setup();
    await until(() => expect(map.getSource('isotherms-src')).toBeDefined());
    const noon = map.getSource('isotherms-src')!.data;

    hook.rerender({ ...props, unit: 'F' });
    expect(JSON.stringify(map.getLayer('isotherms-label')!.layout['text-field'])).toContain('["round",["+",["*",["get","value"],1.8],32]]');

    hook.rerender({ ...props, frame: at('2026-12-20T13:40:00Z') });
    await until(() => expect(reads).toHaveBeenCalledTimes(2));
    expect(reads.mock.calls[1][0]).toMatch(/T1500\.om$/);
    await until(() => expect(map.getSource('isotherms-src')!.data).not.toBe(noon));
    hook.rerender({ ...props, frame: at('2026-12-20T12:10:00Z') });
    await until(() => expect(map.getSource('isotherms-src')!.data).toBe(noon));
    expect(reads).toHaveBeenCalledTimes(2);

    // Moure's una mica no torna a traçar; sortir de la zona, sí.
    act(() => map.moveTo(3, 46.5));
    expect(reads).toHaveBeenCalledTimes(2);
    act(() => map.moveTo(30, 46));
    await until(() => expect(reads).toHaveBeenCalledTimes(3));

    hook.rerender({ ...props, enabled: false });
    expect(ids(map)).toEqual(['z-index-radar', 'z-index-lightning', 'layer-labels']);
    expect(map.getSource('isotherms-src')).toBeUndefined();
  });

  it("si l'estil del mapa encara no és a punt, s'hi posen quan el mapa queda quiet", async () => {
    const { map, styleReadyRef } = await setup({ styleReady: false });
    await until(() => expect(map.handlers.idle?.length).toBe(1));
    expect(map.getSource('isotherms-src')).toBeUndefined();
    styleReadyRef.current = true;
    act(() => map.handlers.idle.forEach((h) => h()));
    expect(map.getSource('isotherms-src')).toBeDefined();
    expect(map.handlers.idle).toEqual([]);
  });

  it('apagada (un altre nivell o un altre fons), no llegeix res', async () => {
    const { map, reads } = await setup({ enabled: false });
    await new Promise((r) => setTimeout(r, 50));
    expect(map.getSource('isotherms-src')).toBeUndefined();
    expect(reads).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
