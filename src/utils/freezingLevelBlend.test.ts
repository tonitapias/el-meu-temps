// src/utils/freezingLevelBlend.test.ts
import { describe, it, expect } from 'vitest';
import { injectFreezingLevelBlend, isFreezingLevelBlendZone } from './freezingLevelBlend';
import { REGIONAL_FREEZING_FLAG_KEY } from '../constants/regionalModels';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';

const VIELHA = { lat: 42.70, lon: 0.80 };     // AROME HD
const PARIS = { lat: 48.86, lon: 2.35 };      // AROME HD (també dins del requadre d'ICON-D2, però AROME va abans)
const ZURICH = { lat: 47.38, lon: 8.54 };     // MeteoSwiss
const MILAN = { lat: 45.46, lon: 9.19 };      // ItaliaMeteo (just al sud del requadre de MeteoSwiss)
const INNSBRUCK = { lat: 47.26, lon: 11.36 }; // GeoSphere (C-LAEF, sense isoterma pròpia)
const KLAGENFURT = { lat: 46.65, lon: 14.32 }; // ItaliaMeteo (sud d'Àustria)
const ZWETTL = { lat: 48.62, lon: 15.20 };    // CHMI (nord d'Àustria)
const AMSTERDAM = { lat: 52.37, lon: 4.90 };  // KNMI
const CAPE_TOWN = { lat: -33.92, lon: 18.42 }; // cap model regional

const TIMES = ['2026-12-20T09:00', '2026-12-20T10:00', '2026-12-20T11:00', '2026-12-20T12:00'];

const build = (
    own: Array<number | null>,
    gfs: Array<number | null> | null,
    extraHourly: Record<string, unknown> = {}
) => ({
    current: { time: TIMES[0], temperature_2m: 0.5 },
    hourly: { time: [...TIMES], temperature_2m: TIMES.map(() => 0.5), freezing_level_height: own, ...extraHourly },
    hourlyComparison: {
        ecmwf: [], icon: [], aifs: [],
        gfs: gfs === null ? [] : gfs.map(v => ({ freezing_level_height: v }))
    },
    daily: { time: ['2026-12-20'] }
}) as unknown as ExtendedWeatherData;

const fl = (d: ExtendedWeatherData) => d.hourly.freezing_level_height as Array<number | null>;

describe('isFreezingLevelBlendZone', () => {
    it('només a les zones de l\'AROME HD, de MeteoSwiss i de GeoSphere', () => {
        expect(isFreezingLevelBlendZone(VIELHA.lat, VIELHA.lon)).toBe(true);
        expect(isFreezingLevelBlendZone(PARIS.lat, PARIS.lon)).toBe(true);
        expect(isFreezingLevelBlendZone(ZURICH.lat, ZURICH.lon)).toBe(true);
        expect(isFreezingLevelBlendZone(INNSBRUCK.lat, INNSBRUCK.lon)).toBe(true);
        expect(isFreezingLevelBlendZone(KLAGENFURT.lat, KLAGENFURT.lon)).toBe(false);
        expect(isFreezingLevelBlendZone(ZWETTL.lat, ZWETTL.lon)).toBe(false);
        expect(isFreezingLevelBlendZone(MILAN.lat, MILAN.lon)).toBe(false);
        expect(isFreezingLevelBlendZone(AMSTERDAM.lat, AMSTERDAM.lon)).toBe(false);
        expect(isFreezingLevelBlendZone(CAPE_TOWN.lat, CAPE_TOWN.lon)).toBe(false);
        expect(isFreezingLevelBlendZone(null, undefined)).toBe(false);
    });
});

describe('injectFreezingLevelBlend', () => {
    it('fa la mitjana de la isoterma principal i la de GFS, hora a hora i arrodonida al metre', () => {
        const out = injectFreezingLevelBlend(build([1400, 1300, 2001, 1200], [800, 700, 1000, 1200]), VIELHA.lat, VIELHA.lon);
        expect(fl(out)).toEqual([1100, 1000, 1501, 1200]);
    });

    it('si falta una de les dues, hi posa l\'altra; si falten totes dues, queda sense', () => {
        const out = injectFreezingLevelBlend(build([null, 1300, null, 1200], [800, null, null, 1000]), VIELHA.lat, VIELHA.lon);
        expect(fl(out)).toEqual([800, 1300, null, 1100]);
    });

    it('les isotermes sota el nivell del mar (ICON les extrapola, GFS dona 0) també es barregen', () => {
        const out = injectFreezingLevelBlend(build([-1280, 400, 1300, 1300], [0, 0, 0, 1300]), PARIS.lat, PARIS.lon);
        expect(fl(out)).toEqual([-640, 200, 650, 1300]);
    });

    it('a la zona de l\'AROME HD no toca les hores on el model regional ha escrit la seva isoterma', () => {
        const data = build([1400, 1400, 1400, 1400], [800, 800, 800, 800], { [REGIONAL_FREEZING_FLAG_KEY]: [1, null, 1, null] });
        expect(fl(injectFreezingLevelBlend(data, VIELHA.lat, VIELHA.lon))).toEqual([1400, 1100, 1400, 1100]);
    });

    it('a la de MeteoSwiss barreja també les hores d\'ICON-CH2, i la marca del model regional s\'hi queda', () => {
        // Les dues primeres hores, ICON-CH2; les altres, ICON (més enllà dels cinc dies del model regional).
        const flags = [1, 1, null, null];
        const data = build([1600, 1500, 1400, 1300], [1000, 900, 800, 700], { [REGIONAL_FREEZING_FLAG_KEY]: flags });
        const out = injectFreezingLevelBlend(data, ZURICH.lat, ZURICH.lon);
        expect(fl(out)).toEqual([1300, 1200, 1100, 1000]);
        expect((out.hourly as unknown as Record<string, unknown>)[REGIONAL_FREEZING_FLAG_KEY]).toEqual(flags);
    });

    it('a la de GeoSphere fa la mitjana i, com a l\'AROME HD, no toca les hores amb isoterma regional', () => {
        const data = build([1400, 1400, 1400, 1400], [800, 800, 800, 800], { [REGIONAL_FREEZING_FLAG_KEY]: [null, null, 1, null] });
        expect(fl(injectFreezingLevelBlend(data, INNSBRUCK.lat, INNSBRUCK.lon))).toEqual([1100, 1100, 1400, 1100]);
    });

    it('fora de les tres zones no fa res', () => {
        for (const where of [MILAN, KLAGENFURT, ZWETTL, AMSTERDAM, CAPE_TOWN]) {
            const data = build([1400, 1400, 1400, 1400], [800, 800, 800, 800]);
            expect(injectFreezingLevelBlend(data, where.lat, where.lon)).toBe(data);
        }
    });

    it('sense GFS (la petició de comparació ha fallat) torna les dades tal com venen', () => {
        const data = build([1400, 1400, 1400, 1400], null);
        (data.hourlyComparison as unknown as { gfs?: unknown }).gfs = undefined;
        expect(injectFreezingLevelBlend(data, VIELHA.lat, VIELHA.lon)).toBe(data);
    });

    it('no muta les dades d\'entrada', () => {
        const data = build([1400, 1300, 1200, 1100], [800, 700, 600, 500]);
        const before = JSON.stringify(data);
        const out = injectFreezingLevelBlend(data, VIELHA.lat, VIELHA.lon);
        expect(JSON.stringify(data)).toBe(before);
        expect(out).not.toBe(data);
        expect(out.hourly).not.toBe(data.hourly);
    });
});
