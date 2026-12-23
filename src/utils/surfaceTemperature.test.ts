import { describe, it, expect } from 'vitest';
import {
  COARSE_GLOBAL_SURFACE_TEMP_MODEL,
  RADAR_DBZ_GREY_OFFSET,
  RAIN_OVER_TEMP_LEGEND_COLORS,
  RAIN_OVER_TEMP_STOPS,
  GLOBAL_SURFACE_TEMP_MODEL,
  SURFACE_TEMP_STOPS,
  TEMP_LEGEND,
  TEMP_LEVEL_VARIABLE,
  UPPER_TEMP_STOPS,
  MID_TEMP_STOPS,
  TEMP_LEVEL_HPA,
  fieldTimeAt,
  nearestValidTime,
  rainOverTempPaint,
  rainOverTempRgba,
  spatialFileUrl,
  surfaceTempColorScale,
  surfaceTempLegendGradient,
  surfaceTempModelsFor,
  surfaceTempRgb,
  surfaceTempTiersFor,
  viewAreaDeg2
} from './surfaceTemperature';
import { getAbsoluteColor } from './temperatureColors';

const hex = (rgb: [number, number, number]) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;

describe('surfaceTempModelsFor', () => {
  it("a Catalunya, l'AROME HD a sobre del global", () => {
    expect(surfaceTempModelsFor(41.39, 2.17)).toEqual({
      global: GLOBAL_SURFACE_TEMP_MODEL,
      coarse: COARSE_GLOBAL_SURFACE_TEMP_MODEL,
      hd: { domain: 'meteofrance_arome_france_hd', label: 'AROME HD' }
    });
  });

  it("a Alemanya (ICON-D2, que la biblioteca encara no llegeix) i fora de tot model HD, només el global", () => {
    expect(surfaceTempModelsFor(52.52, 13.4).hd).toBeNull(); // Berlín
    expect(surfaceTempModelsFor(-33.87, 151.21).hd).toBeNull(); // Sydney
    expect(surfaceTempModelsFor(-33.87, 151.21).global.domain).toBe('ecmwf_ifs');
  });

  it('als EUA, el HRRR', () => {
    expect(surfaceTempModelsFor(39.74, -104.99).hd?.domain).toBe('ncep_hrrr_conus'); // Denver
  });

  it("a 500 i a 850 hPa, només l'ECMWF de 0,25° (el de 9 km i els HD no tenen nivells de pressió), també on hi ha HD", () => {
    const upper = { global: COARSE_GLOBAL_SURFACE_TEMP_MODEL, coarse: COARSE_GLOBAL_SURFACE_TEMP_MODEL, hd: null };
    expect(surfaceTempModelsFor(41.39, 2.17, 'upper')).toEqual(upper);
    expect(surfaceTempModelsFor(39.74, -104.99, 'upper')).toEqual(upper);
    expect(surfaceTempModelsFor(41.39, 2.17, 'mid')).toEqual(upper);
    // I el de 0,25° també a la vista de prop, on a 2 m hi hauria el de 9 km.
    expect(surfaceTempTiersFor(upper, [1.5, 41.0, 3.0, 42.0])).toEqual({ global: COARSE_GLOBAL_SURFACE_TEMP_MODEL, hd: null });
  });

  it('la variable de cada nivell, amb el nom que té al dipòsit', () => {
    expect(TEMP_LEVEL_VARIABLE).toEqual({ surface: 'temperature_2m', mid: 'temperature_850hPa', upper: 'temperature_500hPa' });
    expect(TEMP_LEVEL_HPA).toEqual({ mid: 850, upper: 500 });
  });
});

describe('surfaceTempTiersFor', () => {
  const models = surfaceTempModelsFor(41.39, 2.17);

  it("de prop, l'HD i el global de 9 km", () => {
    // Vista inicial del radar a l'ordinador (zoom 7): uns 7,7° × 3,3°.
    const tiers = surfaceTempTiersFor(models, [-1.7, 40.2, 6.0, 43.5]);
    expect([tiers.hd?.domain, tiers.global.domain]).toEqual(['meteofrance_arome_france_hd', 'ecmwf_ifs']);
  });

  it("al zoom 5 d'un mòbil, encara l'HD, però el global ja és el de 0,25°", () => {
    const tiers = surfaceTempTiersFor(models, [-4.2, 37.7, 8.2, 46.0]); // 12,4° × 8,3°
    expect([tiers.hd?.domain, tiers.global.domain]).toEqual(['meteofrance_arome_france_hd', 'ecmwf_ifs025']);
  });

  it("de lluny, sense l'HD (no se'n veuria el detall i serien uns 3 MB per hora)", () => {
    const tiers = surfaceTempTiersFor(models, [-15, 30, 20, 50]); // la Mediterrània occidental
    expect([tiers.hd, tiers.global.domain]).toEqual([null, 'ecmwf_ifs025']);
  });

  it('una vista girada o buida no fa àrea negativa', () => {
    expect(viewAreaDeg2([10, 40, 5, 45])).toBe(0);
  });
});

describe('nearestValidTime', () => {
  const times = ['2026-12-09T09:00Z', '2026-12-09T10:00Z', '2026-12-09T11:00Z'];
  const at = (iso: string) => Date.parse(iso) / 1000;

  it("l'hora del model més propera al fotograma", () => {
    expect(nearestValidTime(times, at('2026-12-09T10:20Z'))).toBe('2026-12-09T10:00Z');
    expect(nearestValidTime(times, at('2026-12-09T10:40Z'))).toBe('2026-12-09T11:00Z');
  });

  it('cap si el fotograma queda a més d’una hora i mitja de la passada', () => {
    expect(nearestValidTime(times, at('2026-12-09T07:00Z'))).toBeNull();
    expect(nearestValidTime(times, at('2026-12-09T12:20Z'))).toBe('2026-12-09T11:00Z');
    expect(nearestValidTime(times, at('2026-12-09T12:40Z'))).toBeNull();
  });
});

describe('fieldTimeAt', () => {
  const meta = { reference_time: '2026-12-23T12:00:00Z', valid_times: ['2026-12-23T12:00Z', '2026-12-23T15:00Z', '2026-12-23T18:00Z'] };
  const cycle = { runSec: 6 * 3600, stepSec: 3 * 3600 };
  const at = (iso: string) => Date.parse(iso) / 1000;
  const url = (iso: string) => {
    const field = fieldTimeAt(meta, at(iso), cycle);
    return field && spatialFileUrl('ecmwf_ifs025', field.reference, field.valid).split('ecmwf_ifs025/')[1];
  };

  it("de l'última passada, si té l'hora", () => {
    expect(fieldTimeAt(meta, at('2026-12-23T14:40Z'), cycle)).toEqual({ reference: meta.reference_time, valid: '2026-12-23T15:00Z' });
    expect(url('2026-12-23T11:00Z')).toBe('2026/12/23/1200Z/2026-12-23T1200.om');
  });

  it("d'abans que comencés, de la passada que cobria aquella hora", () => {
    expect(url('2026-12-23T10:00Z')).toBe('2026/12/23/0600Z/2026-12-23T0900.om');
    expect(url('2026-12-23T07:00Z')).toBe('2026/12/23/0600Z/2026-12-23T0600.om');
    expect(url('2026-12-22T22:00Z')).toBe('2026/12/22/1800Z/2026-12-22T2100.om');
  });

  it("més enllà de l'última hora, cap", () => {
    expect(fieldTimeAt(meta, at('2026-12-23T23:00Z'), cycle)).toBeNull();
  });
});

describe('spatialFileUrl', () => {
  it('passada i hora en el format del dipòsit', () => {
    expect(spatialFileUrl('meteofrance_arome_france_hd', '2026-12-09T09:00:00Z', '2026-12-09T16:00Z'))
      .toBe('https://openmeteo.s3.amazonaws.com/data_spatial/meteofrance_arome_france_hd/2026/12/09/0900Z/2026-12-09T1600.om');
  });
});

describe('colors', () => {
  it("al centre de cada banda, el color net de la paleta de l'app", () => {
    [-10, 0, 8.5, 16, 23, 29, 36].forEach((c) => expect(hex(surfaceTempRgb(c))).toBe(getAbsoluteColor(c)));
  });

  it('enganxats als extrems', () => {
    const first = SURFACE_TEMP_STOPS[0];
    const last = SURFACE_TEMP_STOPS[SURFACE_TEMP_STOPS.length - 1];
    expect(hex(surfaceTempRgb(first.celsius - 20))).toBe(first.color);
    expect(hex(surfaceTempRgb(last.celsius + 20))).toBe(last.color);
  });

  it("l'escala de la biblioteca: un color cada mig grau", () => {
    const scale = surfaceTempColorScale();
    expect(scale.type).toBe('rgba');
    expect(scale.colors).toHaveLength((scale.max - scale.min) / 0.5);
    expect(scale.colors.every((c) => c[3] === 1)).toBe(true);
  });
});

describe('colors a 500 hPa', () => {
  it("els colors de l'app, del més fred al més càlid, a cada parada", () => {
    UPPER_TEMP_STOPS.forEach(({ celsius, color }) => expect(hex(surfaceTempRgb(celsius, 'upper'))).toBe(color));
    expect(UPPER_TEMP_STOPS.map((s) => s.celsius)).toEqual([...UPPER_TEMP_STOPS.map((s) => s.celsius)].sort((a, b) => a - b));
    // Del cian al vermell, les bandes de la paleta de l'app (temperatureColors.ts), en el mateix ordre.
    expect([-26, -22, -18, -14, -10, -6].map((c) => hex(surfaceTempRgb(c, 'upper'))))
      .toEqual([0, 8.5, 16, 23, 29, 36].map((c) => getAbsoluteColor(c)));
  });

  it("un embossament es distingeix: de l'hivern normal (-20 °C) a un nucli de -30 °C, del verd al blau", () => {
    expect(hex(surfaceTempRgb(-30, 'upper'))).toBe('#3b82f6');
    expect(hex(surfaceTempRgb(-20, 'upper'))).not.toBe(hex(surfaceTempRgb(-30, 'upper')));
    // A 2 m, la paleta s'hauria acabat: tots dos, el mateix indi.
    expect(hex(surfaceTempRgb(-30))).toBe(hex(surfaceTempRgb(-40)));
    expect(hex(surfaceTempRgb(-30, 'upper'))).not.toBe(hex(surfaceTempRgb(-40, 'upper')));
  });

  it("sense el magenta dels nuclis de pluja forta que s'hi pinten a sobre", () => {
    const rainCores = RAIN_OVER_TEMP_STOPS.filter((s) => s.dbz >= 44).map((s) => `#${s.rgba.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`);
    UPPER_TEMP_STOPS.forEach(({ color }) => expect(rainCores).not.toContain(color));
  });

  it("l'escala de la biblioteca cobreix el fred de Sibèria i els tròpics", () => {
    const scale = surfaceTempColorScale('upper');
    expect(scale.min).toBeLessThanOrEqual(-55);
    expect(scale.max).toBeGreaterThanOrEqual(0);
    expect(scale.colors).toHaveLength((scale.max - scale.min) / 0.5);
  });

  it('la llegenda, de -45 a -5 °C, amb el degradat dels mateixos colors', () => {
    expect(TEMP_LEGEND.upper).toEqual({ min: -45, max: -5, ticks: [-45, -35, -25, -15, -5] });
    const [r, g, b] = surfaceTempRgb(-45, 'upper');
    expect(surfaceTempLegendGradient('upper')).toContain(`rgb(${r},${g},${b}) 0%`);
    expect(surfaceTempLegendGradient('upper')).not.toBe(surfaceTempLegendGradient());
  });
});

describe('colors a 850 hPa', () => {
  it("els colors de l'app, en el mateix ordre, un cada 6 graus de -30 a 30 °C", () => {
    MID_TEMP_STOPS.forEach(({ celsius, color }) => expect(hex(surfaceTempRgb(celsius, 'mid'))).toBe(color));
    expect(MID_TEMP_STOPS.map((s) => s.celsius)).toEqual([-30, -24, -18, -12, -6, 0, 6, 12, 18, 24, 30]);
    expect(MID_TEMP_STOPS.map((s) => s.color)).toEqual(UPPER_TEMP_STOPS.map((s) => s.color));
    expect([-12, -6, 0, 6, 12, 18, 24].map((c) => hex(surfaceTempRgb(c, 'mid'))))
      .toEqual([-10, 0, 8.5, 16, 23, 29, 36].map((c) => getAbsoluteColor(c)));
  });

  it('la neu i la calor es distingeixen: -5, 0 i 5 °C, i 15, 20 i 25 °C, cadascun del seu color', () => {
    const snow = [-5, 0, 5].map((c) => hex(surfaceTempRgb(c, 'mid')));
    expect(new Set(snow).size).toBe(3);
    const heat = [15, 20, 25].map((c) => hex(surfaceTempRgb(c, 'mid')));
    expect(new Set(heat).size).toBe(3);
    // A 2 m, la mateixa temperatura és d'un altre color: cada nivell té la seva paleta.
    expect(hex(surfaceTempRgb(0, 'mid'))).not.toBe(hex(surfaceTempRgb(0)));
  });

  it("sense el magenta dels nuclis de pluja forta que s'hi pinten a sobre", () => {
    const rainCores = RAIN_OVER_TEMP_STOPS.filter((s) => s.dbz >= 44).map((s) => `#${s.rgba.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`);
    MID_TEMP_STOPS.forEach(({ color }) => expect(rainCores).not.toContain(color));
  });

  it("l'escala de la biblioteca cobreix l'hivern siberià i l'estiu del Sàhara", () => {
    const scale = surfaceTempColorScale('mid');
    expect(scale.min).toBeLessThanOrEqual(-40);
    expect(scale.max).toBeGreaterThanOrEqual(34);
    expect(scale.colors).toHaveLength((scale.max - scale.min) / 0.5);
  });

  it('la llegenda, de -20 a 30 °C, amb el degradat dels mateixos colors', () => {
    expect(TEMP_LEGEND.mid).toEqual({ min: -20, max: 30, ticks: [-20, -10, 0, 10, 20, 30] });
    const [r, g, b] = surfaceTempRgb(-20, 'mid');
    expect(surfaceTempLegendGradient('mid')).toContain(`rgb(${r},${g},${b}) 0%`);
    expect(surfaceTempLegendGradient('mid')).not.toBe(surfaceTempLegendGradient('upper'));
  });
});

describe('pluja sobre la temperatura', () => {
  it('el gris de les tessel·les dona els dBZ', () => {
    const [r, , , offset] = rainOverTempPaint()['raster-color-mix'];
    const dbz = (grey: number) => r * (grey / 255) + offset;
    expect(dbz(54)).toBeCloseTo(20);
    expect(dbz(RADAR_DBZ_GREY_OFFSET)).toBeCloseTo(0);
  });

  it('blanc cada cop més opac fins a la pluja forta, i després rosa i magenta', () => {
    expect(rainOverTempRgba(0)[3]).toBe(0);
    const whites = [12, 22, 32, 38].map(rainOverTempRgba);
    whites.forEach(([r, g, b]) => expect([r, g, b]).toEqual([255, 255, 255]));
    whites.slice(1).forEach((c, i) => expect(c[3]).toBeGreaterThan(whites[i][3]));
    const [r, g, b] = rainOverTempRgba(52);
    expect(g).toBeLessThan(r);
    expect(g).toBeLessThan(b);
    expect(rainOverTempRgba(90)).toEqual(RAIN_OVER_TEMP_STOPS[RAIN_OVER_TEMP_STOPS.length - 1].rgba);
  });

  it('la llegenda té els 13 passos de 5 a 65 dBZ de les altres paletes', () => {
    expect(RAIN_OVER_TEMP_LEGEND_COLORS).toHaveLength(13);
    expect(RAIN_OVER_TEMP_LEGEND_COLORS[1]).toBe('rgba(255,255,255,0.38)');
  });
});
