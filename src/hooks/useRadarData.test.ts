// src/hooks/useRadarData.test.ts
// Quina font de radar fa servir el mapa i quina poden llegir els avisos
// (2026-11-12): RainViewer ja no anava per sobre de LibreWXR (dues paletes
// barrejades) i LibreWXR publicava hores noves amb la imatge d'Europa quieta.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { areLibreWxrTilesDown, compareFrames, isLibreWxrStuck, TILES_RECHECK_MS, type FrameChange } from '../utils/radarSampling';

const change = vi.hoisted(() => ({ byHost: {} as Record<string, FrameChange | null>, calls: 0 }));
vi.mock('../utils/radarSampling', async (orig) => ({
    ...(await orig<typeof import('../utils/radarSampling')>()),
    measureFrameChange: vi.fn(async (source: { host: string }) => {
        change.calls++;
        return change.byHost[source.host] ?? null;
    })
}));

import { manifestFreshUntil, useRadarData, useRadarSources } from './useRadarData';

const LW_HOST = 'https://api.librewxr.net';
const RV_HOST = 'https://tilecache.rainviewer.com';
const frames = (prefix: string) => Array.from({ length: 12 }, (_, i) => ({ time: 1794435600 + i * 600, path: `/v2/radar/${prefix}${i}` }));
const LW = { host: LW_HOST, radar: { past: frames('lw'), nowcast: [] }, satellite: { infrared: [] } };
const RV = { host: RV_HOST, radar: { past: frames('rv'), nowcast: [] }, satellite: { infrared: [] } };

// Canvi mesurat el 12-11 entre la primera i l'última imatge (~2 h), tessel·la z5 del lloc.
const MEASURED = {
    barcelona: { lw: { changed: 24624, wet: 96036 }, rv: { changed: 132545, wet: 136315 } },
    berlin: { lw: { changed: 0, wet: 49154 }, rv: { changed: 39201, wet: 39425 } },
    lagos: { lw: { changed: 1851, wet: 1853 }, rv: { changed: 0, wet: 0 } },
    oklahoma: { lw: { changed: 0, wet: 0 }, rv: { changed: 20302, wet: 20403 } },
    seattle: { lw: { changed: 2321, wet: 2352 }, rv: { changed: 2498, wet: 2563 } }
};

// Les imatges de cada servidor: arriben, fallen de seguida o queden penjades (el 17-09-2026, les de LibreWXR).
const tiles: { arrive: Record<string, 'ok' | 'error' | 'hang'>; requested: string[] } = { arrive: {}, requested: [] };
class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    crossOrigin = '';
    set src(url: string) {
        tiles.requested.push(url);
        const result = tiles.arrive[new URL(url).origin] ?? 'ok';
        if (result !== 'hang') setTimeout(() => (result === 'ok' ? this.onload : this.onerror)?.(), 0);
    }
}

let lwResponse: unknown;
beforeEach(() => {
    tiles.arrive = {};
    tiles.requested = [];
    vi.stubGlobal('Image', FakeImage);
    change.byHost = {};
    change.calls = 0;
    lwResponse = LW;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).includes('librewxr')) {
            return lwResponse === 'fail' ? new Response('', { status: 503 }) : new Response(JSON.stringify(lwResponse), { status: 200 });
        }
        return new Response(JSON.stringify(RV), { status: 200 });
    }));
});

// La comprovació es desa per lloc i línies temporals: cada prova, un lloc propi (tessel·la z5 diferent).
async function sources(lat: number, lon: number) {
    const hook = renderHook(() => useRadarSources(lat, lon));
    await act(async () => { await hook.result.current.fetchRadarData(true); });
    return hook;
}

describe('isLibreWxrStuck', () => {
    it('amb els canvis mesurats el 12-11: encallat a Barcelona i Berlín, no a Lagos, Oklahoma ni Seattle', () => {
        expect(isLibreWxrStuck(MEASURED.barcelona.lw, MEASURED.barcelona.rv)).toBe(true);
        expect(isLibreWxrStuck(MEASURED.berlin.lw, MEASURED.berlin.rv)).toBe(true);
        expect(isLibreWxrStuck(MEASURED.lagos.lw, MEASURED.lagos.rv)).toBe(false);
        expect(isLibreWxrStuck(MEASURED.oklahoma.lw, MEASURED.oklahoma.rv)).toBe(false);
        expect(isLibreWxrStuck(MEASURED.seattle.lw, MEASURED.seattle.rv)).toBe(false);
    });

    it('sense prou pluja o sense mesura, no; quieta sense RainViewer per comparar, sí', () => {
        expect(isLibreWxrStuck({ changed: 0, wet: 299 }, null)).toBe(false);
        expect(isLibreWxrStuck(null, MEASURED.berlin.rv)).toBe(false);
        expect(isLibreWxrStuck({ changed: 10, wet: 5000 }, null)).toBe(true);
        // Pluja que canvia a poc a poc (60 %): no és encallada encara que RainViewer canviï més.
        expect(isLibreWxrStuck({ changed: 3000, wet: 5000 }, { changed: 4900, wet: 5000 })).toBe(false);
    });
});

describe('compareFrames', () => {
    it('compta els píxels amb eco en alguna imatge i els que han canviat', () => {
        const a = new Uint8ClampedArray([0, 0, 0, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]);
        const b = new Uint8ClampedArray([0, 0, 0, 0, 0, 255, 0, 255, 255, 255, 0, 255, 0, 0, 247, 255]);
        expect(compareFrames(a, b)).toEqual({ wet: 3, changed: 2 });
    });
});

// Auditoria d'UX del 16/11/2026, B9: un manifest d'abans d'un fotograma nou feia demanar el més antic, ja esborrat.
describe('memòria cau del manifest', () => {
    const NEWEST_MS = (1794435600 + 11 * 600) * 1000; // l'últim fotograma de `frames`
    const MIN = 60 * 1000;
    const BOTH = { librewxr: LW, rainviewer: RV };

    it('val 5 minuts, però no més enllà del fotograma següent (l\'últim + 10 min)', () => {
        expect(manifestFreshUntil(BOTH, NEWEST_MS + 1 * MIN)).toBe(NEWEST_MS + 6 * MIN);
        expect(manifestFreshUntil(BOTH, NEWEST_MS + 7 * MIN)).toBe(NEWEST_MS + 10 * MIN);
    });

    it('sense fotogrames, 5 minuts; amb una font endarrerida, com a mínim 1 minut', () => {
        expect(manifestFreshUntil({ librewxr: null, rainviewer: null }, 1000)).toBe(1000 + 5 * MIN);
        expect(manifestFreshUntil(BOTH, NEWEST_MS + 30 * MIN)).toBe(NEWEST_MS + 31 * MIN);
    });

    it('passada l\'hora del fotograma següent, el radar demana un manifest nou encara que no hagin passat 5 minuts', async () => {
        const now = vi.spyOn(Date, 'now');
        const fetchMock = vi.mocked(fetch);
        const { result } = renderHook(() => useRadarData());

        now.mockReturnValue(NEWEST_MS + 7 * MIN);
        await act(async () => { await result.current.fetchRadarData(true); });
        const afterFirst = fetchMock.mock.calls.length;

        // 2 minuts després: encara no toca cap fotograma nou, es fa servir el desat.
        now.mockReturnValue(NEWEST_MS + 9 * MIN);
        await act(async () => { await result.current.fetchRadarData(); });
        expect(fetchMock.mock.calls.length).toBe(afterFirst);

        // 3,5 minuts després de demanar-lo: ja toca el fotograma següent.
        now.mockReturnValue(NEWEST_MS + 10.5 * MIN);
        await act(async () => { await result.current.fetchRadarData(); });
        expect(fetchMock.mock.calls.length).toBe(afterFirst + 2);

        now.mockRestore();
    });
});

describe('useRadarSources', () => {
    it('LibreWXR al dia: el mapa i els avisos fan servir LibreWXR', async () => {
        change.byHost = { [LW_HOST]: MEASURED.seattle.lw, [RV_HOST]: MEASURED.seattle.rv };
        const { result } = await sources(47.6, -122.3);
        await waitFor(() => expect(result.current.mapData?.host).toBe(LW_HOST));
        expect(result.current.samplingData?.host).toBe(LW_HOST);
        expect(result.current.loading).toBe(false);
    });

    it('LibreWXR encallat al lloc: el mapa passa a RainViewer i els avisos no llegeixen res', async () => {
        change.byHost = { [LW_HOST]: MEASURED.barcelona.lw, [RV_HOST]: MEASURED.barcelona.rv };
        const { result } = await sources(41.39, 2.17);
        await waitFor(() => expect(result.current.mapData?.host).toBe(RV_HOST));
        expect(result.current.samplingData).toBeNull();
    });

    it('mentre es fa la primera comprovació, el mapa espera (no pinta LibreWXR per canviar-lo de seguida)', async () => {
        let release: (v: FrameChange) => void = () => {};
        change.byHost = {};
        const pending = new Promise<FrameChange>((r) => { release = r; });
        const { measureFrameChange } = await import('../utils/radarSampling');
        vi.mocked(measureFrameChange).mockImplementationOnce(() => pending);
        const { result } = await sources(52.5, 13.4);
        expect(result.current.mapData).toBeNull();
        expect(result.current.samplingData).toBeNull();
        expect(result.current.loading).toBe(true);
        await act(async () => { release(MEASURED.berlin.lw); await pending; });
        await waitFor(() => expect(result.current.loading).toBe(false));
    });

    it('LibreWXR caigut: el mapa és RainViewer, els avisos no llegeixen res i no cal comprovar res', async () => {
        lwResponse = 'fail';
        const { result } = await sources(6.5, 3.4);
        await waitFor(() => expect(result.current.mapData?.host).toBe(RV_HOST));
        expect(result.current.samplingData).toBeNull();
        expect(change.calls).toBe(0);
    });

    it('la comprovació es fa un sol cop per lloc i línies temporals (el mapa la troba feta pel tauler)', async () => {
        change.byHost = { [LW_HOST]: MEASURED.lagos.lw, [RV_HOST]: MEASURED.lagos.rv };
        const first = await sources(-33.9, 151.2);
        await waitFor(() => expect(first.result.current.mapData?.host).toBe(LW_HOST));
        const calls = change.calls;
        const second = await sources(-33.9, 151.2);
        await waitFor(() => expect(second.result.current.mapData?.host).toBe(LW_HOST));
        expect(change.calls).toBe(calls);
    });
});

describe('areLibreWxrTilesDown', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const check = async () => {
        const result = areLibreWxrTilesDown(LW, RV, 41.39, 2.17);
        await vi.advanceTimersByTimeAsync(TILES_RECHECK_MS + 6000);
        return result;
    };

    it('només si les de LibreWXR no arriben (error o penjades) i les de RainViewer sí', async () => {
        tiles.arrive = { [LW_HOST]: 'hang' };
        expect(await check()).toBe(true);
        tiles.arrive = { [LW_HOST]: 'error' };
        expect(await check()).toBe(true);
        tiles.arrive = {};
        expect(await check()).toBe(false);
    });

    it('si no arriba cap de les dues, la connexió és la que falla: no se sap', async () => {
        tiles.arrive = { [LW_HOST]: 'hang', [RV_HOST]: 'error' };
        expect(await check()).toBeNull();
    });

    it('mira la imatge més nova, la que ensenya el mapa en obrir-se', async () => {
        await check();
        expect(tiles.requested).toHaveLength(2);
        expect(tiles.requested[0]).toContain(`${LW_HOST}/v2/radar/lw11/512/5/`);
        expect(tiles.requested[1]).toContain(`${RV_HOST}/v2/radar/rv11/512/5/`);
    });
});

// 2026-09-17: LibreWXR publicava la llista d'hores però cap imatge no arribava, i el mapa quedava sense pluja.
describe('useRadarSources, amb les imatges de LibreWXR que no arriben', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    // Un manifest nou (10 minuts després): es torna a mirar.
    const later = (steps: number) => ({
        ...LW, radar: { ...LW.radar, past: LW.radar.past.map((f, i) => ({ time: f.time + steps * 600, path: `/v2/radar/lw${i + steps}` })) }
    });

    it('la pluja passa a RainViewer, els avisos no llegeixen res, i torna a LibreWXR quan tornen a arribar', async () => {
        change.byHost = { [RV_HOST]: MEASURED.seattle.rv };
        tiles.arrive = { [LW_HOST]: 'hang' };
        const { result } = await sources(60, 25);
        await wait(0);
        // Fins al segon intent, LibreWXR: una connexió fluixa no ha de canviar la font.
        expect(result.current.loading).toBe(false);
        expect(result.current.mapData?.host).toBe(LW_HOST);

        await wait(TILES_RECHECK_MS + 6000);
        expect(result.current.mapData?.host).toBe(RV_HOST);
        expect(result.current.samplingData).toBeNull();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('LibreWXR no arriben'));

        // Amb dades noves i encara sense imatges, es queda a RainViewer mentre es torna a mirar.
        lwResponse = later(1);
        await act(async () => { await result.current.fetchRadarData(true); });
        await wait(0);
        expect(result.current.mapData?.host).toBe(RV_HOST);
        await wait(TILES_RECHECK_MS + 6000);
        expect(result.current.mapData?.host).toBe(RV_HOST);

        // Un mapa que s'obre llavors en un altre lloc no espera el segon intent.
        const other = await sources(-10, -50);
        await wait(0);
        expect(other.result.current.mapData?.host).toBe(RV_HOST);
        await wait(TILES_RECHECK_MS + 6000);

        change.byHost = { [LW_HOST]: MEASURED.seattle.lw, [RV_HOST]: MEASURED.seattle.rv };
        lwResponse = later(2);
        await act(async () => { await result.current.fetchRadarData(true); });
        await wait(0);
        expect(result.current.mapData?.host).toBe(LW_HOST);
        expect(result.current.samplingData?.host).toBe(LW_HOST);
    });

    it('amb una connexió fluixa (les de LibreWXR arriben al segon intent), es queda a LibreWXR', async () => {
        change.byHost = { [RV_HOST]: MEASURED.seattle.rv };
        const { result } = await sources(35, 139);
        await wait(TILES_RECHECK_MS + 6000);
        expect(result.current.mapData?.host).toBe(LW_HOST);
        expect(result.current.samplingData?.host).toBe(LW_HOST);
    });

    it('sense connexió (no arriba cap imatge), no canvia de font', async () => {
        tiles.arrive = { [LW_HOST]: 'hang', [RV_HOST]: 'hang' };
        const { result } = await sources(35, -100);
        await wait(TILES_RECHECK_MS + 6000);
        expect(result.current.mapData?.host).toBe(LW_HOST);
    });
});
