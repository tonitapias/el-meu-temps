import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { KEEP_ON_FAILURE_MS, REFRESH_MS, RETRY_BASE_MS, useHdTimeline } from './useHdTimeline';
import { fetchSatProxy } from '../../services/satProxyBase';

vi.mock('../../services/satProxyBase', () => ({ fetchSatProxy: vi.fn(), recheckSatProxy: vi.fn() }));
const listFetch = vi.mocked(fetchSatProxy);

const T0 = 1797960000;
const list = (latest: number) => ({ layer: 'mtg', latest, cadence: 600, source: 'caps', colour: null });
const ok = (latest: number) => async () => new Response(JSON.stringify(list(latest)), { status: 200 });
const down = async () => { throw new DOMException('signal is aborted without reason', 'AbortError'); };
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = () => renderHook(({ enabled }: { enabled: boolean }) => useHdTimeline(enabled), { initialProps: { enabled: true } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date((T0 + 1800) * 1000));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  listFetch.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useHdTimeline', () => {
  it('demana la llista a la xarxa, mai a la memòria cau del navegador, i la refresca cada 5 min', async () => {
    listFetch.mockImplementation(ok(T0));
    const { result } = mount();
    await advance(0);
    expect(result.current.state).toMatchObject({ status: 'ready', timeline: { latest: T0 } });
    expect(listFetch).toHaveBeenCalledWith('/hd/meteosat/latest', expect.any(Number), { cache: 'no-store' });

    listFetch.mockImplementation(ok(T0 + 600));
    await advance(REFRESH_MS - 1);
    expect(listFetch).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(listFetch).toHaveBeenCalledTimes(2);
    expect(result.current.state.timeline?.latest).toBe(T0 + 600);
  });

  it('la primera llista triga massa: hora calculada, i es torna a provar al cap de 15 s, no de 5 min', async () => {
    listFetch.mockImplementation(down);
    const { result } = mount();
    await advance(0);
    expect(result.current.state.status).toBe('failed');

    listFetch.mockImplementation(ok(T0));
    await advance(RETRY_BASE_MS);
    expect(result.current.state).toMatchObject({ status: 'ready', timeline: { latest: T0 } });
    // Un cop recuperada, un altre cop cada 5 min.
    await advance(REFRESH_MS - 1);
    expect(listFetch).toHaveBeenCalledTimes(2);
  });

  it('fallades seguides: cada vegada més separades (màxim 5 min) i sense moure l\'hora calculada a cada intent', async () => {
    listFetch.mockImplementation(down);
    const { result } = mount();
    await advance(0);
    const { nowSec } = result.current.state;
    const { version } = result.current;
    await advance(RETRY_BASE_MS); // 15 s
    await advance(RETRY_BASE_MS * 2); // 45 s
    await advance(RETRY_BASE_MS * 4); // 1 min 45 s
    expect(listFetch).toHaveBeenCalledTimes(4);
    expect(result.current.state.nowSec).toBe(nowSec);
    expect(result.current.version).toBe(version);
    // 2 min, 4 min i, a partir d'aquí, cada 5 min.
    await advance(RETRY_BASE_MS * 8);
    await advance(RETRY_BASE_MS * 16);
    expect(listFetch).toHaveBeenCalledTimes(6);
    expect(result.current.state.nowSec).toBeGreaterThan(nowSec);
    await advance(REFRESH_MS - 1);
    expect(listFetch).toHaveBeenCalledTimes(6);
    await advance(1);
    expect(listFetch).toHaveBeenCalledTimes(7);
  });

  it('una actualització que falla no llença la llista bona; si les fallades duren 10 min, sí', async () => {
    listFetch.mockImplementation(ok(T0));
    const { result } = mount();
    await advance(0);
    listFetch.mockImplementation(down);
    await advance(REFRESH_MS);
    expect(listFetch).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ status: 'ready', timeline: { latest: T0 } });

    await advance(KEEP_ON_FAILURE_MS);
    expect(result.current.state).toMatchObject({ status: 'failed', timeline: null });
  });

  it('en amagar la capa deixa de demanar', async () => {
    listFetch.mockImplementation(down);
    const hook = mount();
    await advance(0);
    hook.rerender({ enabled: false });
    await advance(REFRESH_MS * 3);
    expect(listFetch).toHaveBeenCalledTimes(1);
  });
});
