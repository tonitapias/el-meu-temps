// src/utils/radarReality.test.ts
// L'avís "el radar veu pluja que la previsió no té": intensitat, extensió (rainFractionAround) i la pluja que s'ha avançat.
import { describe, it, expect } from 'vitest';
import { firstForecastRainHour, isRadarRainConfirmed, radarNowWeatherCode, radarRainIntensity, rainExtent } from './radarReality';
import { kmPerTilePixel, rainFractionAround } from './radarSampling';

describe('radarRainIntensity', () => {
    it('amb els llindars del codi del temps (1,5 i 4 mm/h)', () => {
        expect(radarRainIntensity(0.6)).toBe('light');
        expect(radarRainIntensity(1.33)).toBe('light'); // 25 dBZ
        expect(radarRainIntensity(1.5)).toBe('moderate');
        expect(radarRainIntensity(2.73)).toBe('moderate'); // 30 dBZ
        expect(radarRainIntensity(4)).toBe('moderate');
        expect(radarRainIntensity(11.5)).toBe('heavy'); // 40 dBZ
    });
});

describe('rainExtent', () => {
    it('aïllat per sota del 30 %, àmplia a partir del 60 %, i entremig no es diu res', () => {
        expect(rainExtent(null)).toBeNull();
        expect(rainExtent(0.05)).toBe('local');
        expect(rainExtent(0.45)).toBeNull();
        expect(rainExtent(0.6)).toBe('wide');
        expect(rainExtent(1)).toBe('wide');
    });
});

describe('firstForecastRainHour', () => {
    // Sant Feliu Sasserra, 18-11-2026 a les 23:13 (AROME HD): res fins a la 01:00 i després 4-6 mm/h.
    const hours = [
        { time: '2026-11-18T23:00', precip: 0 },
        { time: '2026-11-19T00:00', precip: 0.1 },
        { time: '2026-11-19T01:00', precip: 4 },
        { time: '2026-11-19T02:00', precip: 6 },
        { time: '2026-11-19T03:00', precip: 6 },
        { time: '2026-11-19T04:00', precip: 1 }
    ];

    it("la primera hora amb pluja (≥ 0,2 mm) de les tres següents a l'actual", () => {
        expect(firstForecastRainHour(hours)).toBe('01:00');
    });

    it("l'hora actual no compta (ja la mira l'avís), ni la pluja de més enllà de 3 h", () => {
        const later = hours.map((h, i) => ({ ...h, precip: i === 0 || i === 4 ? 5 : 0 }));
        expect(firstForecastRainHour(later)).toBeNull();
    });

    it('sense sèrie o amb forats, cap hora', () => {
        expect(firstForecastRainHour(undefined)).toBeNull();
        expect(firstForecastRainHour([])).toBeNull();
        expect(firstForecastRainHour([hours[0], { time: '2026-11-19T00:00', precip: null }])).toBeNull();
    });
});

const LW = 'https://api.librewxr.net';
// Una imatge de valors de w x h; `wet(x, y)` hi posa el píxel de 35 dBZ (~5,6 mm/h): el gris és el dBZ + 32.
const image = (w: number, h: number, wet: (x: number, y: number) => boolean, color = [67, 67, 67, 255]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (wet(x, y)) data.set(color, (y * w + x) * 4);
    return data;
};

describe('rainFractionAround', () => {
    it('tot el voltant amb pluja: 1; només el centre: gairebé 0', () => {
        expect(rainFractionAround(LW, image(21, 21, () => true), 21, 21, 10, 10, 10, 0.5)).toBe(1);
        const lone = rainFractionAround(LW, image(21, 21, (x, y) => x === 10 && y === 10), 21, 21, 10, 10, 10, 0.5);
        expect(lone).toBeGreaterThan(0);
        expect(lone).toBeLessThan(0.01);
    });

    it('mig cercle amb pluja: ~0,5', () => {
        const f = rainFractionAround(LW, image(41, 41, (x) => x < 20), 41, 41, 20, 20, 20, 0.5);
        expect(f).toBeGreaterThan(0.45);
        expect(f).toBeLessThan(0.55);
    });

    it("l'eco més feble que el llindar no compta com a pluja", () => {
        // 18 dBZ: hi ha eco, però per sota de 0,5 mm/h.
        const faint = image(21, 21, () => true, [50, 50, 50, 255]);
        expect(rainFractionAround(LW, faint, 21, 21, 10, 10, 10, 0.5)).toBe(0);
        // 19 dBZ (0,56 mm/h), sí; i si és neu, també.
        expect(rainFractionAround(LW, image(21, 21, () => true, [51, 51, 51, 255]), 21, 21, 10, 10, 10, 0.5)).toBe(1);
        expect(rainFractionAround(LW, image(21, 21, () => true, [179, 179, 179, 255]), 21, 21, 10, 10, 10, 0.5)).toBe(1);
    });

    it('a la vora de la imatge, només compta la part del cercle que hi és', () => {
        // El lloc a la cantonada: se'n veu un quart de cercle, tot moll. 1, no 0,25 (el que és fora no és "sec").
        expect(rainFractionAround(LW, image(10, 10, () => true), 10, 10, 0, 0, 8, 0.5)).toBe(1);
    });
});

describe('kmPerTilePixel', () => {
    it('al zoom 8 de 512 px, a 42° de latitud, uns 0,23 km per píxel (10 km ≈ 44 px)', () => {
        const km = kmPerTilePixel(42, 8);
        expect(km).toBeCloseTo(0.227, 2);
        expect(Math.round(10 / km)).toBe(44);
    });
});

describe('isRadarRainConfirmed', () => {
    it('cal pluja (0,5 mm/h) a les dues darreres imatges: un eco solt no canvia la icona', () => {
        expect(isRadarRainConfirmed(false, 2.7, 1.3)).toBe(true);
        expect(isRadarRainConfirmed(false, 2.7, 0)).toBe(false);
        expect(isRadarRainConfirmed(false, 2.7, null)).toBe(false);
        expect(isRadarRainConfirmed(false, 0.3, 2.7)).toBe(false);
    });

    it('un cop confirmada, s\'hi queda mentre la darrera en vegi almenys 0,2 mm/h (sense parpelleig)', () => {
        expect(isRadarRainConfirmed(true, 0.3, null)).toBe(true);
        expect(isRadarRainConfirmed(true, 2.7, 0)).toBe(true);
        expect(isRadarRainConfirmed(true, 0.15, 2.7)).toBe(false);
    });
});

describe('radarNowWeatherCode', () => {
    // Lluny de la isoterma (pluja): 12 °C a 100 m amb la isoterma a 2.500 m.
    const rain = (mm: number, fraction: number | null) => radarNowWeatherCode(mm, fraction, 12, 2500, 100);

    it('pluja amb la intensitat de l\'avís: feble, moderada, forta', () => {
        expect(rain(0.8, 1)).toBe(61);
        expect(rain(2.7, 1)).toBe(63);
        expect(rain(11.5, 1)).toBe(65);
        // Entre ruixat local i zona àmplia, pluja.
        expect(rain(0.8, 0.45)).toBe(61);
        expect(rain(0.8, null)).toBe(61);
    });

    it('un ruixat aïllat és un ruixat', () => {
        expect(rain(0.8, 0.1)).toBe(80);
        expect(rain(2.7, 0.1)).toBe(81);
        expect(rain(11.5, 0.1)).toBe(82);
    });

    it('neu i aiguaneu amb la regla de la neu del motor, amb la mateixa intensitat', () => {
        expect(radarNowWeatherCode(0.8, 1, -8, 1500, 3143)).toBe(71);
        expect(radarNowWeatherCode(2.7, 0.1, -8, 1500, 3143)).toBe(73);
        expect(radarNowWeatherCode(11.5, 1, 1.5, 1400, 1500)).toBe(75);
        expect(radarNowWeatherCode(0.8, 1, 3, 1350, 1200)).toBe(68);
        expect(radarNowWeatherCode(2.7, 1, 3, 1350, 1200)).toBe(69);
    });

    it('amb inversió, o sense temperatura o isoterma, la icona no es toca', () => {
        expect(radarNowWeatherCode(2.7, 1, -7, 1610, 83)).toBeNull();
        expect(radarNowWeatherCode(2.7, 1, null, 2500, 100)).toBeNull();
        expect(radarNowWeatherCode(2.7, 1, 12, null, 100)).toBeNull();
    });
});
