import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { CLOUD_RECHECK_MS, METEOSAT_CLOUDS_MAX_AGE_SEC, useCloudSatellite, type CloudView } from './useCloudSatellite';
import type { HdTimelineState } from './useHdTimeline';
import { fetchSatProxy } from '../../services/satProxyBase';
import { DEFAULT_OVERLAYS } from '../../utils/radarLayerPrefs';

vi.mock('../../services/satProxyBase', () => ({ fetchSatProxy: vi.fn() }));
const tileFetch = vi.mocked(fetchSatProxy);

const T0 = 1797940800;
const data = (infrared: number[], opts: { host?: string; frame?: number } = {}) => ({
  host: opts.host ?? 'https://api.librewxr.net',
  radar: { past: [{ time: opts.frame ?? T0, path: '/v2/radar/x' }], nowcast: [] },
  satellite: { infrared: infrared.map((t) => ({ time: t, path: `/v2/satellite/${t}` })) }
});
const RAINVIEWER = data([], { host: 'https://tilecache.rainviewer.com' });
const mtg = (latest = T0 - 1800, over: object = {}): HdTimelineState =>
  ({ status: 'ready', timeline: { layer: 'mtg', latest, cadence: 600, source: 'caps', ...over }, nowSec: T0 });
const PENDING: HdTimelineState = { status: 'pending', timeline: null, nowSec: 0 };

const EUROPE: CloudView = { meteosatOnly: true, nearest: 'meteosat' };
const WORLD_FROM_EUROPE: CloudView = { meteosatOnly: false, nearest: 'meteosat' };
const AMERICA: CloudView = { meteosatOnly: false, nearest: 'goes' };

// La transparent d'1×1 del worker (68 bytes) i una tessel·la de LibreWXR sense cap núvol (2.199), mesurades el 22-12-2026.
const EMPTY = 68;
const CLEAR_SKY = 2199;
const tile = (bytes: number, status = 200) => async () => new Response(new Uint8Array(bytes), { status });
/** Cada font amb la seva mida de tessel·la. */
const tiles = (sizes: { meteosat?: number; global?: number }) => tileFetch.mockImplementation(async (path) =>
  new Response(new Uint8Array((path.startsWith('/hd/') ? sizes.meteosat : sizes.global) ?? CLEAR_SKY), { status: 200 }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const recheck = () => act(async () => { await vi.advanceTimersByTimeAsync(CLOUD_RECHECK_MS); });
const both = async () => { await settle(); await recheck(); await settle(); await recheck(); };
const paths = () => tileFetch.mock.calls.map(([p]) => p);

const NUVOLS = DEFAULT_OVERLAYS;
const CAP = { ...NUVOLS, satIR: false };
const HD_COLOUR = { ...CAP, hdMeteosat: true };
const HD_IR = { ...HD_COLOUR, hdColour: false };

type Props = Parameters<typeof useCloudSatellite>[0];
const BARCELONA = { lat: 41.4, lon: 2.17 };
const NEW_YORK = { lat: 40.71, lon: -74.01 };
const mount = (props: Partial<Props> = {}) => {
  let current: Props = { data: data([T0]), ...BARCELONA, chosen: NUVOLS, view: EUROPE, meteosat: mtg(), ...props };
  const hook = renderHook((p: Props) => useCloudSatellite(p), { initialProps: current });
  return {
    // Amb els «Núvols», l'IR global es dibuixa si i només si no hi ha cap satèl·lit.
    result: { get current() {
      const { satellite, withoutGlobal } = hook.result.current;
      expect(withoutGlobal).toBe(satellite !== null);
      return satellite;
    } },
    images: hook.result,
    set: (next: Partial<Props>) => { current = { ...current, ...next }; hook.rerender(current); }
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  tileFetch.mockReset();
  tileFetch.mockImplementation(tile(CLEAR_SKY));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useCloudSatellite: Meteosat o l\'IR global', () => {
  it('a Europa, Meteosat des del principi, i la global ni es demana', async () => {
    const { result, set } = mount({ data: null, meteosat: PENDING });
    expect(result.current).toBe('meteosat');
    set({ data: data([T0]), meteosat: mtg() });
    await both();
    expect(result.current).toBe('meteosat');
    // Una sola tessel·la, la del lloc, de la franja més nova.
    expect(paths()).toEqual([`/hd/mtg/v1/${T0 - 1800}/6/32/23.png`]);
  });

  it('a Amèrica, o amb el mapa tan lluny que en surt, l\'IR global', async () => {
    const america = mount({ ...NEW_YORK, view: AMERICA });
    await both();
    expect(america.result.current).toBeNull();
    expect(paths().every((p) => p.startsWith('/sat/6/18/24.png'))).toBe(true);
    const far = mount({ view: WORLD_FROM_EUROPE });
    await both();
    expect(far.result.current).toBeNull();
  });

  it('segueix on mira el mapa, també des d\'un lloc d\'Amèrica', () => {
    const { result, set } = mount({ ...NEW_YORK, view: AMERICA });
    expect(result.current).toBeNull();
    set({ view: EUROPE });
    expect(result.current).toBe('meteosat');
    set({ view: AMERICA });
    expect(result.current).toBeNull();
  });

  it('sense «Núvols» triats (o al mapa de vent) no fa res', async () => {
    const { result } = mount({ chosen: CAP, data: RAINVIEWER });
    await both();
    expect(result.current).toBeNull();
    expect(tileFetch).not.toHaveBeenCalled();
  });
});

describe('useCloudSatellite: si Meteosat falla, l\'IR global', () => {
  it('quan no respon, quan l\'hora és calculada i quan va més endarrerit que la global', () => {
    const { result, set } = mount({ meteosat: { status: 'failed', timeline: null, nowSec: T0 } });
    expect(result.current).toBeNull();
    set({ meteosat: mtg(T0 - 1800, { source: 'computed' }) });
    expect(result.current).toBeNull();
    set({ meteosat: mtg(T0 - METEOSAT_CLOUDS_MAX_AGE_SEC - 600) });
    expect(result.current).toBeNull();
    set({ meteosat: mtg(T0 - METEOSAT_CLOUDS_MAX_AGE_SEC) });
    expect(result.current).toBe('meteosat');
  });

  it('quan les seves tessel·les arriben buides dues vegades; en tornar, Meteosat', async () => {
    tiles({ meteosat: EMPTY });
    const { result, set } = mount();
    await settle();
    expect(result.current).toBe('meteosat');
    await recheck();
    expect(result.current).toBeNull();
    expect(tileFetch.mock.calls[1][2]).toEqual({ cache: 'reload' });

    tiles({});
    set({ data: data([T0]) });
    expect(result.current).toBeNull(); // fins que no se sap, la que hi havia
    await settle();
    expect(result.current).toBe('meteosat');
  });

  it('al cap Nord, MSG (la reserva del worker) no hi arriba', () => {
    const nordkapp = { lat: 71.1, lon: 25.8 };
    expect(mount({ ...nordkapp }).result.current).toBe('meteosat');
    expect(mount({ ...nordkapp, meteosat: mtg(T0 - 1800, { layer: 'msg' }) }).result.current).toBeNull();
    expect(mount({ meteosat: mtg(T0 - 1800, { layer: 'msg' }) }).result.current).toBe('meteosat');
  });

  it('si fallen totes dues, no hi posa cap satèl·lit', async () => {
    tiles({ meteosat: EMPTY, global: EMPTY });
    const { result } = mount();
    await both();
    expect(result.current).toBeNull();
  });
});

describe('useCloudSatellite: si l\'IR global falla, el satèl·lit més proper', () => {
  it('sense imatges a les dades (RainViewer), i no cal demanar res', async () => {
    const { result } = mount({ ...NEW_YORK, view: AMERICA, data: RAINVIEWER });
    expect(result.current).toBe('goes');
    await both();
    expect(tileFetch).not.toHaveBeenCalled();
    expect(mount({ view: WORLD_FROM_EUROPE, data: RAINVIEWER }).result.current).toBe('meteosat');
  });

  it('mentre no hi ha dades del radar, no diu res', () => {
    expect(mount({ ...NEW_YORK, view: AMERICA, data: null }).result.current).toBeNull();
  });

  it('demana la tessel·la del lloc de la imatge més nova; un cel sense núvols no és una caiguda', async () => {
    const { result } = mount({ ...NEW_YORK, view: AMERICA, data: data([T0 - 3600, T0, T0 - 7200]) });
    await both();
    expect(result.current).toBeNull();
    expect(paths()).toEqual([`/sat/6/18/24.png?host=${encodeURIComponent('https://api.librewxr.net')}&path=${encodeURIComponent(`/v2/satellite/${T0}`)}`]);
  });

  it('amb la transparent dues vegades seguides, sí; una sola tessel·la lenta, no', async () => {
    tiles({ global: EMPTY });
    const { result } = mount({ ...NEW_YORK, view: AMERICA });
    await settle();
    expect(result.current).toBeNull();
    await recheck();
    expect(result.current).toBe('goes');

    tiles({});
    tileFetch.mockImplementationOnce(tile(EMPTY));
    const slow = mount({ ...NEW_YORK, view: AMERICA });
    await both();
    expect(slow.result.current).toBeNull();
  });

  it('si el worker no respon no se sap: ni hi entra ni en surt', async () => {
    tileFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result, set } = mount({ ...NEW_YORK, view: AMERICA });
    await both();
    expect(result.current).toBeNull();

    tiles({ global: EMPTY });
    set({ data: data([T0 + 3600]) });
    await both();
    expect(result.current).toBe('goes');

    tileFetch.mockImplementation(tile(0, 503));
    set({ data: data([T0 + 7200]) });
    await both();
    expect(result.current).toBe('goes');

    // LibreWXR torna, amb la mateixa imatge (n'hi ha una per hora).
    tiles({});
    set({ data: data([T0 + 7200]) });
    await settle();
    expect(result.current).toBeNull();
  });
});

describe("useCloudSatellite: amb els «Núvols» en color de Meteosat, l'IR global a sota només on fa falta", () => {
  const NONE = { satellite: null, withoutGlobal: true };
  const UNDER = { satellite: null, withoutGlobal: false };

  it('no, si tot el que es veu és a la seva zona; en sortir-ne, sí', async () => {
    const { images, set } = mount({ chosen: HD_IR });
    await both();
    expect(images.current).toEqual(NONE);
    expect(paths()).toEqual([`/hd/mtg/v1/${T0 - 1800}/6/32/23.png`]);
    set({ view: WORLD_FROM_EUROPE });
    expect(images.current).toEqual(UNDER);
    set({ view: EUROPE });
    expect(images.current).toEqual(NONE);
  });

  it('sí, si Meteosat no respon o les seves tessel·les arriben buides', async () => {
    expect(mount({ chosen: HD_IR, meteosat: { status: 'failed', timeline: null, nowSec: T0 } }).images.current).toEqual(UNDER);
    tiles({ meteosat: EMPTY });
    const { images } = mount({ chosen: HD_IR });
    await both();
    expect(images.current).toEqual(UNDER);
  });

  it("en color, es comprova la imatge en color, amb la seva hora; si no n'hi ha, la d'infraroig", async () => {
    const colour = { latest: T0 - 3000, cadence: 600, source: 'caps' };
    const { images, set } = mount({ chosen: HD_COLOUR, meteosat: mtg(T0 - 1800, { colour }) });
    await both();
    expect(images.current).toEqual(NONE);
    expect(paths()).toEqual([`/hd/mtg/geocolour/v1/${T0 - 3000}/6/32/23.png`]);
    set({ meteosat: mtg(T0 - 1800, { colour: { ...colour, latest: T0 - METEOSAT_CLOUDS_MAX_AGE_SEC - 600 } }) });
    expect(images.current).toEqual(UNDER);
    set({ meteosat: mtg(T0 - 1800, { colour: null }) });
    await both();
    expect(images.current).toEqual(NONE);
    expect(paths()[paths().length - 1]).toBe(`/hd/mtg/v1/${T0 - 1800}/6/32/23.png`);
  });

  it('GOES i Himawari continuen amb el global a sota, i no es demana res', async () => {
    const { images } = mount({ chosen: { ...CAP, hdGoes: true } });
    await both();
    expect(images.current).toEqual(UNDER);
    expect(tileFetch).not.toHaveBeenCalled();
  });
});
