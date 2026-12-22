// src/hooks/radarSamplingHooks.test.ts
// Lectura puntual del radar (useRadarRealityCheck, useRadarNowcastTiming) quan una tessel·la no es pot llegir:
// el 26-10-2026 dues de LibreWXR van fallar per CORS, i RainViewer al zoom 8 respon una imatge "Zoom Level Not Supported".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { echoOfPixel, radarTileUrl, sampleZoomForHost } from '../utils/radarSampling';
import { radarRainIntensity } from '../utils/radarReality';

const LW = { host: 'https://api.librewxr.net', radar: { past: [{ path: '/v2/radar/100', time: 100 }], nowcast: [{ path: '/v2/radar/n1', time: 4102444800 }, { path: '/v2/radar/n2', time: 4102445400 }] } };
const RV = { host: 'https://tilecache.rainviewer.com', radar: { past: [{ path: '/v2/radar/rv1', time: 100 }], nowcast: [] } };

// radarData = la font que dibuixa el mapa (LibreWXR, o RainViewer si LibreWXR no respon); librewxrData = la que es pot mostrejar.
const radar = vi.hoisted(() => ({ data: { radarData: null as unknown, librewxrData: null as unknown } }));
// La tria de font (LibreWXR encallat, etc.) es prova a useRadarData.test.ts: aquí, la que reben els avisos.
vi.mock('./useRadarData', () => ({
    useRadarSources: () => ({ samplingData: radar.data.librewxrData, mapData: radar.data.radarData, fetchRadarData: vi.fn() })
}));

/** Un píxel de la tessel·la de valors de LibreWXR: el dBZ + 32, i 128 més si és neu. */
const grey = (dbz: number, snow = false): [number, number, number, number] => {
    const v = dbz + 32 + (snow ? 128 : 0);
    return [v, v, v, 255];
};

// Píxels: 35 dBZ (pluja clara) o transparent (sense eco); null = tessel·la il·legible.
const WET = grey(35);
const DRY: [number, number, number, number] = [0, 0, 0, 0];
const pixels = vi.hoisted(() => ({ byUrl: new Map<string, [number, number, number, number] | null>(), calls: [] as string[] }));
const pixelFor = (url: string) => {
    pixels.calls.push(url);
    for (const [key, value] of pixels.byUrl) if (url.includes(key)) return value;
    return DRY;
};
vi.mock('../utils/radarSampling', async (orig) => ({
    ...(await orig<typeof import('../utils/radarSampling')>()),
    fetchTilePixel: vi.fn(async (url: string) => pixelFor(url)),
    // L'avís de pluja llegeix el píxel i el voltant (rainFractionAround es prova a radarSampling.test.ts).
    fetchTileSample: vi.fn(async (url: string) => {
        const pixel = pixelFor(url);
        return pixel ? { pixel, rainFraction: pixel[3] ? 1 : 0 } : null;
    })
}));

import { useRadarRealityCheck } from './useRadarRealityCheck';
import { useRadarNowcastTiming } from './useRadarNowcastTiming';
import { useRadarPlaceRain } from './radar/useRadarPlaceRain';
import { buildRadarTimeline } from '../utils/radarTimeline';

beforeEach(() => {
    pixels.byUrl.clear();
    pixels.calls.length = 0;
    radar.data = { radarData: LW, librewxrData: LW };
});

describe('sampleZoomForHost', () => {
    it('RainViewer, zoom 7 (al 8 dona una imatge d\'error); LibreWXR, 8', () => {
        expect(sampleZoomForHost(RV.host)).toBe(7);
        expect(sampleZoomForHost(LW.host)).toBe(8);
        // La que es dibuixa va sense l'opció de neu (snow=0): la neu moderada tindria el blau de la pluja feble.
        expect(radarTileUrl(RV.host, '/v2/radar/rv1', { z: 7, x: 64, y: 47 })).toBe('https://tilecache.rainviewer.com/v2/radar/rv1/512/7/64/47/6/1_0.png');
    });
});

describe('useRadarRealityCheck', () => {
    it('llegeix el píxel de LibreWXR al zoom 8', async () => {
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.hasDiscrepancy).toBe(true));
        expect(pixels.calls).toHaveLength(1);
        expect(pixels.calls[0]).toContain('librewxr.net/v2/radar/100/512/8/');
        expect(result.current.rainFraction).toBe(1);
    });

    // 22-12-2026: es llegia el color del mapa, que va a graons de 5 dBZ, i se'n deia el mínim: de 26 a 29 dBZ (1,5-2,4 mm/h,
    // moderada) sortien 1,3 mm/h («feble»), i de 33 i 34 (4,2-4,9, forta), 2,7 («moderada»).
    it.each([[27, 1.77, 'moderate'], [33, 4.2, 'heavy'], [25, 1.33, 'light']] as const)(
        'llegeix el valor exacte, no el mínim del color: %i dBZ', async (dbz, mm, intensity) => {
            pixels.byUrl.set('/v2/radar/100/', grey(dbz));
            const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
            await waitFor(() => expect(result.current.hasDiscrepancy).toBe(true));
            expect(result.current.radarMmPerHour).toBeCloseTo(mm, 1);
            expect(radarRainIntensity(result.current.radarMmPerHour)).toBe(intensity);
            expect(pixels.calls[0]).toMatch(/\/0\/0_1\.png$/);
        });

    it('avisa a partir de 0,5 mm/h de debò: 19 dBZ (0,56) sí, 18 (0,49) no', async () => {
        pixels.byUrl.set('/v2/radar/100/', grey(19));
        const { result, unmount } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.hasDiscrepancy).toBe(true));
        unmount();
        pixels.byUrl.set('/v2/radar/100/', grey(18));
        const weaker = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(weaker.result.current.radarMmPerHour).toBeGreaterThan(0.4));
        expect(weaker.result.current.hasDiscrepancy).toBe(false);
    });

    // L'11-11 la neu feble es llegia com a ~1.500 mm/h i la moderada, com si no hi hagués res.
    it('la neu té la mateixa intensitat que la pluja', async () => {
        pixels.byUrl.set('/v2/radar/100/', grey(27, true));
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.hasDiscrepancy).toBe(true));
        expect(result.current.radarMmPerHour).toBeCloseTo(1.77, 1);
    });

    it('un píxel que no és de l\'escala de valors no se sap llegir: no avisa', async () => {
        pixels.byUrl.set('/v2/radar/100/', [255, 255, 0, 255]);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(pixels.calls).toHaveLength(1));
        await new Promise(r => setTimeout(r, 20));
        expect(result.current).toMatchObject({ radarDbz: null, radarMmPerHour: 0, hasDiscrepancy: false });
    });

    it('si la previsió ja porta pluja ara, no avisa', async () => {
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0.8));
        await waitFor(() => expect(pixels.calls).toHaveLength(1));
        await waitFor(() => expect(result.current.radarMmPerHour).toBeGreaterThan(0.5));
        expect(result.current.hasDiscrepancy).toBe(false);
    });

    it('si la tessel·la de LibreWXR no es pot llegir, no avisa i no llegeix la de RainViewer', async () => {
        pixels.byUrl.set('/v2/radar/100/', null);
        pixels.byUrl.set('/v2/radar/rv1/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(pixels.calls.length).toBeGreaterThan(0));
        await new Promise(r => setTimeout(r, 20));
        expect(result.current.hasDiscrepancy).toBe(false);
        expect(pixels.calls.some(u => u.includes('rainviewer.com'))).toBe(false);
    });

    it('amb LibreWXR caigut (el mapa dibuixa RainViewer), no mostreja res', async () => {
        radar.data = { radarData: RV, librewxrData: null };
        pixels.byUrl.set('/v2/radar/rv1/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await new Promise(r => setTimeout(r, 20));
        expect(pixels.calls).toEqual([]);
        expect(result.current.hasDiscrepancy).toBe(false);
    });
});

// La pluja "confirmada" (la que canvia la icona de la targeta d'Ara): a les dues darreres imatges, i s'hi queda mentre
// la darrera en vegi una mica (isRadarRainConfirmed).
describe('useRadarRealityCheck — pluja confirmada', () => {
    // 15 dBZ ≈ 0,32 mm/h (entre els dos llindars) i 10 dBZ ≈ 0,15 mm/h (per sota de tots dos).
    const MID = grey(15);
    const WEAK = grey(10);
    const frames = (...times: number[]) => ({ host: LW.host, radar: { past: times.map(t => ({ path: `/v2/radar/${t}`, time: t })), nowcast: [] } });
    const use = (source: unknown) => { radar.data = { radarData: source, librewxrData: source }; };

    it('pluja a les dues darreres imatges: confirmada (llegeix també la penúltima)', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/90/', WET);
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.confirmed).toBe(true));
        expect(result.current.hasDiscrepancy).toBe(true);
        expect(pixels.calls.some(u => u.includes('/v2/radar/90/512/8/'))).toBe(true);
    });

    it('només a la darrera: l\'avís sí, la confirmació no', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.hasDiscrepancy).toBe(true));
        expect(pixels.calls).toHaveLength(2);
        expect(result.current.confirmed).toBe(false);
    });

    it('sense pluja clara a la darrera, ni es llegeix la penúltima', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/90/', WET);
        pixels.byUrl.set('/v2/radar/100/', MID);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.radarMmPerHour).toBeGreaterThan(0.2));
        expect(pixels.calls).toHaveLength(1);
        expect(result.current.confirmed).toBe(false);
        expect(result.current.hasDiscrepancy).toBe(false);
    });

    it('confirmada, s\'hi queda amb una imatge més feble; per sota de 0,2 mm/h, ja no', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/90/', WET);
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result, rerender } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0));
        await waitFor(() => expect(result.current.confirmed).toBe(true));

        pixels.byUrl.set('/v2/radar/110/', MID);
        use(frames(100, 110));
        rerender();
        await waitFor(() => expect(result.current.radarMmPerHour).toBeLessThan(0.5));
        expect(result.current.confirmed).toBe(true);
        expect(result.current.hasDiscrepancy).toBe(true);

        pixels.byUrl.set('/v2/radar/120/', WEAK);
        use(frames(110, 120));
        rerender();
        await waitFor(() => expect(result.current.radarMmPerHour).toBeLessThan(0.2));
        expect(result.current.confirmed).toBe(false);
        expect(result.current.hasDiscrepancy).toBe(false);
    });

    it('si la previsió ja hi porta pluja, confirmada però sense avís', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/90/', WET);
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result } = renderHook(() => useRadarRealityCheck(41.98, 2.82, 0.8));
        await waitFor(() => expect(result.current.confirmed).toBe(true));
        expect(result.current.hasDiscrepancy).toBe(false);
    });

    it('en canviar de lloc, la lectura de l\'anterior ja no val (ni per a la confirmació)', async () => {
        use(frames(90, 100));
        pixels.byUrl.set('/v2/radar/90/', WET);
        pixels.byUrl.set('/v2/radar/100/', WET);
        const { result, rerender } = renderHook(({ lat, lon }) => useRadarRealityCheck(lat, lon, 0), { initialProps: { lat: 41.98, lon: 2.82 } });
        await waitFor(() => expect(result.current.confirmed).toBe(true));
        rerender({ lat: 40.42, lon: -3.7 });
        expect(result.current.confirmed).toBe(false);
        expect(result.current.hasDiscrepancy).toBe(false);
    });
});

describe('useRadarNowcastTiming', () => {
    it('plou ara i la imatge següent no es pot llegir: no anuncia que la pluja s\'acaba', async () => {
        pixels.byUrl.set('/v2/radar/100/', WET);
        pixels.byUrl.set('/v2/radar/n1/', null);
        pixels.byUrl.set('/v2/radar/n2/', DRY);
        const { result } = renderHook(() => useRadarNowcastTiming(41.98, 2.82));
        await waitFor(() => expect(pixels.calls.some(u => u.includes('/n1/'))).toBe(true));
        await new Promise(r => setTimeout(r, 20));
        expect(result.current.transition).toBeNull();
    });

    it('amb totes les imatges llegibles, sí que troba quan s\'acaba', async () => {
        pixels.byUrl.set('/v2/radar/100/', WET);
        pixels.byUrl.set('/v2/radar/n1/', WET);
        pixels.byUrl.set('/v2/radar/n2/', DRY);
        const { result } = renderHook(() => useRadarNowcastTiming(41.98, 2.82));
        await waitFor(() => expect(result.current.transition?.type).toBe('end'));
    });

    it('amb el valor exacte: comença a 19 dBZ (0,56 mm/h), que amb el color del mapa semblaven 0,3; també si és neu', async () => {
        for (const wet of [grey(19), grey(19, true)]) {
            pixels.byUrl.set('/v2/radar/100/', grey(18));
            pixels.byUrl.set('/v2/radar/n1/', grey(18));
            pixels.byUrl.set('/v2/radar/n2/', wet);
            const { result, unmount } = renderHook(() => useRadarNowcastTiming(41.98, 2.82));
            await waitFor(() => expect(result.current.transition?.type).toBe('start'));
            unmount();
        }
        expect(pixels.calls.every(u => u.includes('/0/0_1.png'))).toBe(true);
    });

    it('amb LibreWXR caigut (el mapa dibuixa RainViewer), no mostreja res', async () => {
        radar.data = { radarData: RV, librewxrData: null };
        const { result } = renderHook(() => useRadarNowcastTiming(41.98, 2.82));
        await new Promise(r => setTimeout(r, 20));
        expect(pixels.calls).toEqual([]);
        expect(result.current.transition).toBeNull();
    });
});

// LibreWXR serveix la projecció d'una hora i la imatge mesurada d'aquella hora a la mateixa adreça.
describe('useRadarNowcastTiming — adreça de la projecció', () => {
    it('la projecció es llegeix amb una adreça pròpia, i la imatge mesurada amb la seva', async () => {
        renderHook(() => useRadarNowcastTiming(41.98, 2.82));
        await waitFor(() => expect(pixels.calls.some(u => u.includes('/v2/radar/n1/'))).toBe(true));
        expect(pixels.calls.filter(u => u.includes('/v2/radar/n')).every(u => u.endsWith('.png?p=100'))).toBe(true);
        expect(pixels.calls.filter(u => u.includes('/v2/radar/100/')).every(u => u.endsWith('.png'))).toBe(true);
    });
});

describe('useRadarPlaceRain — la pluja del lloc a cada imatge de la barra', () => {
    const T = 1_797_970_200;
    const timelineOf = (host: string, end: number, nowcast = 1) => buildRadarTimeline({
        host,
        radar: {
            past: [end - 600, end].map(time => ({ path: `/v2/radar/${time}`, time })),
            nowcast: Array.from({ length: nowcast }, (_, i) => end + (i + 1) * 600).map(time => ({ path: `/v2/radar/${time}`, time }))
        }
    } as unknown as Parameters<typeof buildRadarTimeline>[0], true);

    it('una lectura per imatge, en ordre; la que no es pot llegir queda sense valor, no com a seca', async () => {
        const timeline = timelineOf(LW.host, T);
        pixels.byUrl.set(`/v2/radar/${T - 600}/`, grey(33));
        pixels.byUrl.set(`/v2/radar/${T + 600}/`, null);
        const { result } = renderHook(() => useRadarPlaceRain(timeline, 41.98, 2.82));
        expect(result.current).toEqual([null, null, null]);
        await waitFor(() => expect(result.current[0]).not.toBeNull());
        // El valor exacte: del verd fosc del mapa (30-35 dBZ) només se'n podria dir el mínim, 2,7 mm/h.
        expect(result.current[0]!.dbz).toBe(33);
        expect(result.current[0]!.mmPerHour).toBeCloseTo(4.2, 1);
        expect(result.current[1]).toEqual({ dbz: 0, mmPerHour: 0, snow: false });
        expect(result.current[2]).toBeNull();
        // La tessel·la de valors: sense suavitzar i amb la neu a part.
        expect(pixels.calls.every(u => /\/512\/7\/\d+\/\d+\/0\/0_1\.png/.test(u))).toBe(true);
    });

    it('diu quina és de neu, mesurada o projectada', async () => {
        const timeline = timelineOf(LW.host, T + 24000);
        pixels.byUrl.set(`/v2/radar/${T + 23400}/`, grey(20));
        pixels.byUrl.set(`/v2/radar/${T + 24000}/`, grey(20, true));
        pixels.byUrl.set(`/v2/radar/${T + 24600}/`, grey(24, true));
        const { result } = renderHook(() => useRadarPlaceRain(timeline, 41.98, 2.82));
        await waitFor(() => expect(result.current.every(Boolean)).toBe(true));
        expect(result.current.map(r => [r!.dbz, r!.snow])).toEqual([[20, false], [20, true], [24, true]]);
        // La mateixa intensitat, plogui o nevi.
        expect(result.current[0]!.mmPerHour).toBe(result.current[1]!.mmPerHour);
    });

    it('en entrar una imatge nova, només llegeix les que falten (la projecció d\'abans no val per a la mesurada)', async () => {
        const first = timelineOf(LW.host, T + 6000);
        const { result, rerender } = renderHook(({ timeline }) => useRadarPlaceRain(timeline, 41.98, 2.82), { initialProps: { timeline: first } });
        await waitFor(() => expect(result.current.every(Boolean)).toBe(true));
        pixels.calls.length = 0;
        rerender({ timeline: timelineOf(LW.host, T + 6600) });
        await waitFor(() => expect(result.current.every(Boolean)).toBe(true));
        expect(pixels.calls.map(u => u.slice(u.indexOf('/v2/radar/') + 10).replace(/\/.*\.png/, '')).sort()).toEqual([`${T + 6600}`, `${T + 7200}?p=${T + 6600}`]);
    });

    // RainViewer no fa cas de l'esquema de grisos: hi surten els seus colors.
    it('RainViewer es llegeix amb la seva paleta', async () => {
        const timeline = timelineOf(RV.host, T, 0);
        pixels.byUrl.set(`/v2/radar/${T}/`, [206, 192, 135, 150]);
        const { result } = renderHook(() => useRadarPlaceRain(timeline, 41.98, 2.82));
        await waitFor(() => expect(result.current[1]).not.toBeNull());
        expect(result.current[1]!.dbz).toBeCloseTo(10, 0);
    });

    it('una que falla es torna a provar un sol cop, després de les altres', async () => {
        const timeline = timelineOf(LW.host, T + 12000);
        const failing = `/v2/radar/${T + 12000}/`;
        pixels.byUrl.set(failing, null);
        const { result } = renderHook(() => useRadarPlaceRain(timeline, 41.98, 2.82));
        await waitFor(() => expect(pixels.calls.filter(u => u.includes(failing))).toHaveLength(2));
        await new Promise(r => setTimeout(r, 20));
        expect(pixels.calls).toHaveLength(4);
        expect(pixels.calls[3]).toContain(failing);
        expect(result.current.map(Boolean)).toEqual([true, false, true]);
    });

    it('sense línia temporal (el mapa de vent) no llegeix res', async () => {
        const { result } = renderHook(() => useRadarPlaceRain(null, 41.98, 2.82));
        await new Promise(r => setTimeout(r, 20));
        expect(result.current).toEqual([]);
        expect(pixels.calls).toEqual([]);
    });
});

describe('echoOfPixel — RainViewer', () => {
    const RAIN_VIEWER = 'https://tilecache.rainviewer.com';
    // Taula oficial de RainViewer (rainviewer_api_colors_table.csv, «Universal Blue»).
    it.each([[5, 146, 136, 113], [10, 206, 192, 135], [15, 136, 221, 238], [20, 0, 163, 224], [30, 0, 85, 136], [40, 255, 170, 0], [50, 193, 0, 0], [60, 255, 119, 255]])(
        'pluja, %i dBZ', (dbz, r, g, b) => {
            const echo = echoOfPixel(RAIN_VIEWER, [r, g, b, 255])!;
            expect(echo.dbz).toBeCloseTo(dbz, 0);
            expect(echo.snow).toBe(false);
        });
    // Mesurats sobre tessel·les reals (22-12-2026): el color de la neu i el dBZ de la pluja al mateix píxel.
    it.each([[8, 192, 255, 255], [12, 178, 242, 255], [15, 159, 223, 255], [20, 127, 191, 255], [28, 85, 149, 255], [36, 59, 123, 255], [45, 31, 95, 255], [53, 6, 69, 255]])(
        'neu, %i dBZ', (dbz, r, g, b) => {
            const echo = echoOfPixel(RAIN_VIEWER, [r, g, b, 255])!;
            expect(Math.abs(echo.dbz - dbz)).toBeLessThan(1.1);
            expect(echo.snow).toBe(true);
        });
    // En roses, la barreja de pluja i neu: no se'n diu neu.
    it.each([[9, 255, 185, 206], [16, 255, 159, 188], [23, 255, 134, 170]])(
        'barreja, %i dBZ', (dbz, r, g, b) => {
            const echo = echoOfPixel(RAIN_VIEWER, [r, g, b, 255])!;
            expect(Math.abs(echo.dbz - dbz)).toBeLessThan(1.1);
            expect(echo.snow).toBe(false);
        });
    it('les vores gairebé transparents de la pluja no són pluja forta', () => {
        expect(echoOfPixel(RAIN_VIEWER, [114, 110, 97, 46])).toEqual({ dbz: 0, snow: false });
        expect(echoOfPixel(RAIN_VIEWER, [130, 123, 105, 73])!.dbz).toBeLessThan(6);
    });
    it('les vores gairebé transparents de la barreja no són calamarsa (blanca a la taula de la pluja)', () => {
        expect(echoOfPixel(RAIN_VIEWER, [255, 251, 252, 12])!.dbz).toBe(0);
        expect(echoOfPixel(RAIN_VIEWER, [255, 255, 255, 255])!.dbz).toBe(65);
    });
    it('transparent, sense eco', () => { expect(echoOfPixel(RAIN_VIEWER, [0, 0, 0, 0])).toEqual({ dbz: 0, snow: false }); });
});

describe('echoOfPixel — LibreWXR', () => {
    it.each([[42, 10, false], [87, 55, false], [170, 10, true], [200, 40, true]])('gris %i: %i dBZ, neu %s', (v, dbz, snow) => {
        expect(echoOfPixel(LW.host, [v, v, v, 255])).toEqual({ dbz, snow });
    });
    it('sense eco', () => { expect(echoOfPixel(LW.host, [0, 0, 0, 0])).toEqual({ dbz: 0, snow: false }); });
    // Si el servidor canviés la paleta, val més no dir res que inventar una intensitat.
    it('si no és de l\'escala de grisos, no se sap', () => { expect(echoOfPixel(LW.host, [255, 255, 0, 255])).toBeNull(); });
});
