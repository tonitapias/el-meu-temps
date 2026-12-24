// src/hooks/radar/useSurfaceTemperature.test.ts
// Les lectures de la temperatura en canviar d'hora: a la previsió a 6 dies només es llegeix la que es demana. El 23/12/2026,
// movent la barra, les hores d'abans continuaven baixant i la que es volia no arribava. I la pluja prevista: un sol model.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Map as MapboxMap } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';

const T0 = Date.parse('2026-12-24T00:00:00Z') / 1000;
const HOUR = 3600;
const reads = vi.hoisted(() => [] as Array<{ url: string; signal: AbortSignal; done: () => void }>);

vi.mock('./spatialLatest', () => ({
  loadSpatialLatest: async () => ({
    reference_time: '2026-12-23T18:00:00Z',
    valid_times: Array.from({ length: 48 }, (_, k) => new Date((T0 + k * HOUR) * 1000).toISOString())
  })
}));
vi.mock('./openMeteoLayerLib', () => ({
  appOmProtocolSettings: { colorScales: {} },
  omProtocol: () => {},
  addMapboxProtocolSupport: () => ({ addProtocol: () => {}, createRasterSource: (url: string) => ({ url }) }),
  updateCurrentBounds: () => {},
  currentBounds: [0, 40, 4, 43],
  getRanges: () => [],
  // L'HD cobreix tota la vista: només es dibuixa ell.
  domainOptions: ['meteofrance_arome_france_hd', 'ecmwf_ifs', 'ecmwf_ifs025'].map((value) =>
    ({ value, grid: { type: 'regular', latMin: 37, lonMin: -12, dx: 0.01, dy: 0.01, nx: 2801, ny: 1791 } })),
  // Un domini que no va per paral·lels: una franja de 37 a 55 graus nord.
  getDomainBoundary: () => [[-12, 37], [16, 37], [16, 55], [-12, 55], [-12, 37]],
  getValueFromLatLong: async () => ({ value: 10 }),
  getProtocolInstance: () => ({
    omFileReader: {
      prefetchVariable: (url: string, _variable: string, _ranges: unknown, signal: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
          reads.push({ url, signal, done: resolve });
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    }
  })
}));

import { useSurfaceTemperature } from './useSurfaceTemperature';

type Handler = (e?: unknown) => void;
type ViewBox = [w: number, s: number, e: number, n: number];
function fakeMap(first: ViewBox = [1, 41, 3, 42.5]) {
  let view = first;
  const layers = new Map<string, Record<string, unknown>>([[Z_LAYERS.PIS_4B_OUTLINES, {}]]);
  const sources = new Set<string>(), loaded = new Set<string>();
  const urls: string[] = [];
  const handlers = new Map<string, Set<Handler>>();
  const map = {
    getBounds: () => ({ getWest: () => view[0], getSouth: () => view[1], getEast: () => view[2], getNorth: () => view[3] }),
    getLayer: (id: string) => layers.get(id),
    addLayer: (l: { id: string; paint: Record<string, unknown> }) => { layers.set(l.id, { ...l.paint }); },
    removeLayer: (id: string) => { layers.delete(id); },
    getSource: (id: string) => (sources.has(id) ? {} : undefined),
    addSource: (id: string, source?: { url: string }) => { sources.add(id); if (source?.url) urls.push(source.url); },
    removeSource: (id: string) => { sources.delete(id); },
    setPaintProperty: (id: string, key: string, value: unknown) => { (layers.get(id) as Record<string, unknown>)[key] = value; },
    isSourceLoaded: (id: string) => loaded.has(id),
    on: (ev: string, cb: Handler) => { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev)!.add(cb); },
    off: (ev: string, cb: Handler) => { handlers.get(ev)?.delete(cb); }
  };
  const hourOf = (id: string) => /T(\d\d)/.exec(id)?.[1];
  return {
    map: map as unknown as MapboxMap,
    move: (next: ViewBox) => { view = next; handlers.get('moveend')?.forEach((cb) => cb()); },
    /** Les capes que es veuen, amb el model, l'hora i els colors. */
    visible: () => [...layers].filter(([id, paint]) => id.startsWith('sfc-temp-') && Number(paint['raster-opacity']) > 0.01).map(([id]) => id.replace('sfc-temp-', '')),
    layerCount: () => [...layers.keys()].filter((id) => id.startsWith('sfc-temp-')).length,
    urls: () => urls,
    /** Les hores (UTC) que tenen una capa al mapa. */
    hours: () => [...layers.keys()].filter((id) => id.startsWith('sfc-temp-')).map(hourOf),
    /** La capa d'una hora acaba de carregar. */
    finish: (hour: string, tier = '') => {
      const sourceId = [...sources].find((id) => hourOf(id) === hour && id.includes(tier))!;
      loaded.add(sourceId);
      handlers.get('sourcedata')?.forEach((cb) => cb({ sourceId, tile: {} }));
    }
  };
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const open = async (dropAbandoned: boolean) => {
  const fake = fakeMap();
  const refs = { mapRef: { current: fake.map }, styleReadyRef: { current: true } };
  const hook = renderHook(({ k, ahead }: { k: number; ahead?: number[] }) => useSurfaceTemperature({
    ...refs, webglKey: 0, enabled: true, lat: 41.4, lon: 2.17, frameTimestamp: T0 + k * HOUR, dropAbandoned,
    prefetchSecs: ahead?.map((h) => T0 + h * HOUR)
  }), { initialProps: { k: 1 } as { k: number; ahead?: number[] } });
  await act(async () => { await vi.dynamicImportSettled(); });
  await settle();
  return { fake, ...hook };
};
const reading = () => reads.filter((r) => !r.signal.aborted).map((r) => /T(\d\d)00\.om/.exec(r.url)?.[1]);

describe('useSurfaceTemperature → les hores que ja no es volen', () => {
  beforeEach(() => { reads.length = 0; });

  it('a la previsió, en passar per unes quantes hores només queda la que es demana (i la que es veia)', async () => {
    const { fake, rerender, result } = await open(true);
    act(() => fake.finish('01'));
    expect(result.current.readyAtSec).toBe(T0 + HOUR);
    for (const k of [5, 9, 13, 17]) { rerender({ k }); await settle(); }
    expect(fake.hours()).toEqual(['01', '17']);
    expect(reading()).toEqual(['17']);
    expect(result.current).toMatchObject({ state: 'loading', readyAtSec: null });
    act(() => fake.finish('17'));
    expect(result.current).toMatchObject({ state: 'ready', readyAtSec: T0 + 17 * HOUR });
  });

  it('al radar, que torna una vegada i una altra a les mateixes hores, les que carreguen es queden (tres com a molt)', async () => {
    const { fake, rerender } = await open(false);
    act(() => fake.finish('01'));
    rerender({ k: 2 }); await settle();
    rerender({ k: 3 }); await settle();
    expect(fake.hours()).toEqual(['01', '02', '03']);
    rerender({ k: 4 }); await settle();
    expect(fake.hours()).toEqual(['01', '03', '04']);
  });

  it('les hores següents es llegeixen quan la d\'ara ja es veu, i en pausa es cancel·len', async () => {
    const { fake, rerender } = await open(true);
    rerender({ k: 1, ahead: [2, 3, 4, 5] }); await settle();
    expect(reading()).toEqual(['01']);
    act(() => fake.finish('01'));
    reads.find((r) => r.url.includes('T0100'))?.done();
    await settle();
    expect(reading()).toEqual(['01', '02', '03', '04', '05']);
    // En avançar, la que ja s'estava llegint no torna a començar.
    rerender({ k: 2, ahead: [3, 4, 5, 6] }); await settle();
    expect(reads.filter((r) => r.url.includes('T0200'))).toHaveLength(1);
    rerender({ k: 2 }); await settle();
    expect(reads.filter((r) => /T0[3-6]00/.test(r.url)).every((r) => r.signal.aborted)).toBe(true);
    expect(reads.find((r) => r.url.includes('T0200'))?.signal.aborted).toBe(false);
  });
});

describe('useSurfaceTemperature → la pluja prevista', () => {
  const HD = 'hd-meteofrance_arome_france_hd';
  const openRain = async (view?: ViewBox, rainTheme: 'dark' | 'light' = 'dark') => {
    const fake = fakeMap(view);
    const refs = { mapRef: { current: fake.map }, styleReadyRef: { current: true } };
    const hook = renderHook(({ k, theme }: { k: number; theme: 'dark' | 'light' }) => useSurfaceTemperature({
      ...refs, webglKey: 0, enabled: true, lat: 41.4, lon: 2.17, frameTimestamp: T0 + k * HOUR, dropAbandoned: true, level: 'rain', rainTheme: theme
    }), { initialProps: { k: 5, theme: rainTheme } });
    await act(async () => { await vi.dynamicImportSettled(); });
    await settle();
    return { fake, ...hook };
  };
  beforeEach(() => { reads.length = 0; });

  it("demana mm/h de l'hora que s'acaba, amb els colors del mapa, i diu quina estona és", async () => {
    const { fake, result, rerender } = await openRain();
    act(() => fake.finish('05'));
    expect(fake.visible()).toEqual([`${HD}-2026-12-24T05:00:00.000Z-rain-dark-a1`]);
    expect(fake.urls()[0]).toMatch(/T0500\.om\?variable=precipitation&delta_time_hours=1&dark=true$/);
    expect(result.current).toMatchObject({ state: 'ready', label: 'AROME HD', validSec: T0 + 5 * HOUR, hours: 1 });
    expect(await result.current.sampleAt(41.4, 2.17)).toMatchObject({ kind: 'rain', mmPerHour: 10, hours: 1 });
    rerender({ k: 5, theme: 'light' }); await settle();
    expect(fake.urls().slice(-1)[0]).toMatch(/&dark=false$/);
  });

  it("mentre es llegeix una altra hora, el que es diu és el que encara es veu", async () => {
    const { fake, result, rerender } = await openRain();
    act(() => fake.finish('05'));
    rerender({ k: 9, theme: 'dark' }); await settle();
    expect(fake.visible()).toHaveLength(1);
    expect(result.current).toMatchObject({ state: 'loading', readyAtSec: null, validSec: T0 + 5 * HOUR });
    act(() => fake.finish('09'));
    expect(result.current).toMatchObject({ state: 'ready', validSec: T0 + 9 * HOUR });
    expect(fake.visible()).toEqual([expect.stringContaining('T09')]);
  });

  it("si l'HD no cobreix tota la vista, només el global; i mai els dos alhora en passar de l'un a l'altre", async () => {
    const { fake } = await openRain();
    act(() => fake.finish('05'));
    act(() => fake.move([-2, 35, 6, 44]));
    await settle();
    // El global es llegeix, però encara no surt: a sota de l'HD serien dues pluges.
    expect(fake.visible()).toEqual([expect.stringContaining(HD)]);
    act(() => fake.finish('05', 'global'));
    expect(fake.visible()).toEqual([expect.stringMatching(/^global-ecmwf_ifs-/)]);
  });

  it("a la vora de l'HD (Galícia), on l'app tampoc no el fa servir, el global", async () => {
    const { fake } = await openRain([-9, 42, -7.5, 43.5]);
    expect(fake.visible()).toEqual([expect.stringMatching(/^global-ecmwf_ifs-/)]);
    expect(fake.layerCount()).toBe(1);
  });

  it('de molt lluny, el global de 25 km', async () => {
    const { fake } = await openRain([-20, 25, 25, 60]);
    expect(fake.visible()).toEqual([expect.stringMatching(/^global-ecmwf_ifs025-/)]);
  });
});
