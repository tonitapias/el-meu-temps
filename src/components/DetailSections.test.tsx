// src/components/DetailSections.test.tsx
// La pestanya Detall en dos grups: cap giny es perd, el que destaca surt en targeta i la resta en una fila que obre el
// mateix modal, amb el mateix nom accessible.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/react';
import DetailSections from './DetailSections';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';
import type { Language } from '../translations';

const weather = (current: Record<string, unknown> = {}, cape = 90) => ({
  current: {
    time: '2026-12-24T03:00', weather_code: 1, temperature_2m: 8, apparent_temperature: 6, relative_humidity_2m: 56, is_day: 0,
    wind_speed_10m: 3, wind_direction_10m: 90, wind_gusts_10m: 6, pressure_msl: 1030, visibility: 24000,
    cloud_cover_low: 30, cloud_cover_mid: 0, cloud_cover_high: 0, ...current,
  },
  hourly: { time: ['2026-12-24T03:00'], temperature_2m: [8], apparent_temperature: [6], cape: [cape] },
  daily: { time: ['2026-12-24'] },
  location: { name: 'Barcelona', latitude: 41.3888, longitude: 2.159 },
  elevation: 12, timezone: 'Europe/Madrid', utc_offset_seconds: 3600,
}) as unknown as ExtendedWeatherData;

const handlers = () => ({
  onShowStormModal: vi.fn(), onShowAqiModal: vi.fn(), onShowUvModal: vi.fn(), onShowPressureModal: vi.fn(),
  onShowComfortModal: vi.fn(), onShowVisibilityModal: vi.fn(), onShowCloudLayersModal: vi.fn(),
  onShowSnowLevelModal: vi.fn(), onShowWindModal: vi.fn(), onShowTemperatureModal: vi.fn(),
});
const show = (data: ExtendedWeatherData, opts: { aqi?: number; lang?: Language; freezingLevel?: number; code?: number } = {}) => {
  const on = handlers();
  render(
    <DetailSections weatherData={data} aqiData={{ current: { european_aqi: opts.aqi ?? 17 } }} lang={opts.lang ?? 'ca'} unit="C"
      freezingLevel={opts.freezingLevel ?? 2905} effectiveCode={opts.code ?? 1} {...on} />
  );
  return on;
};
const names = (root: HTMLElement) => within(root).getAllByRole('button').map(b => b.getAttribute('aria-label'));

afterEach(cleanup);

describe('DetailSections', () => {
  it('un dia tranquil: la temperatura gran i la resta en una llista que diu que no hi ha res a destacar', () => {
    show(weather());
    expect(screen.queryByRole('region', { name: 'Destaca ara' })).toBeNull();
    const list = screen.getByRole('region', { name: 'Res a destacar ara' });
    expect(within(list).getAllByRole('listitem').map(li => li.textContent)).toEqual([
      'Vent3 km/h EVentolina', 'Índex UV0,0Baix', 'Visibilitat24 kmExcel·lent', 'AireBonaAQI 17', expect.stringMatching(/^Núvols\d+ %/),
      'Pressió1030 hPa', "Rosada0°56 % d'humitat", 'TempestaAire estableCAPE 90', 'Cota de neu2605 m',
    ]);
    // Les deu lectures de sempre: nou files i la temperatura.
    expect(screen.getAllByRole('button')).toHaveLength(10);
    expect(within(list).queryByRole('button', { name: /^Temperatura/ })).toBeNull();
  });

  it('el que destaca puja en targeta sencera, i ja no és a la llista', () => {
    show(weather({ wind_gusts_10m: 65 }), { aqi: 78 });
    const top = screen.getByRole('region', { name: 'Destaca ara' });
    const list = screen.getByRole('region', { name: 'La resta' });
    expect(names(top)).toEqual(['Vent 3 km/h E · Detall', "Qualitat de l'aire dolenta · Detall"]);
    expect(names(list)).toHaveLength(7);
    expect(names(list).some(n => /^(Vent|Qualitat)/.test(n ?? ''))).toBe(false);
  });

  it('una targeta destacada sola ocupa tota la fila; dues, mitja cadascuna', () => {
    show(weather({ wind_gusts_10m: 65 }));
    expect(screen.getByRole('button', { name: /^Vent/ }).className).toContain('col-span-full');
    cleanup();
    show(weather({ wind_gusts_10m: 65 }, 2050));
    expect(screen.getByRole('button', { name: /^Vent/ }).className).not.toContain('col-span-full');
    expect(screen.getByRole('button', { name: /^Risc de tempesta/ }).className).not.toContain('col-span-full');
  });

  it('al PC, la llista va al costat amb una fila de targetes i, amb més, a sota en dues columnes', () => {
    const listOf = () => screen.getByRole('region', { name: 'La resta' });
    show(weather({ wind_gusts_10m: 65 }, 2050));
    expect(listOf().parentElement?.className).toContain('xl:grid-cols-[');
    expect(within(listOf()).getByRole('list').className).not.toContain('xl:grid-cols-2');
    cleanup();
    show(weather({ wind_gusts_10m: 65 }, 2050), { aqi: 78 });
    expect(listOf().parentElement?.className).not.toContain('xl:grid');
    expect(within(listOf()).getByRole('list').className).toContain('xl:grid-cols-2');
    expect(screen.getByRole('button', { name: /^Qualitat/ }).className).toContain('xl:col-span-6');
  });

  it('cada fila obre el modal del seu giny', () => {
    const on = show(weather());
    for (const li of screen.getAllByRole('listitem')) fireEvent.click(within(li).getByRole('button'));
    const { onShowTemperatureModal, ...rest } = on;
    for (const fn of Object.values(rest)) expect(fn).toHaveBeenCalledTimes(1);
    expect(onShowTemperatureModal).not.toHaveBeenCalled();
  });

  it('la boira confirmada destaca; una visibilitat baixa sense confirmar, no', () => {
    show(weather({ visibility: 800 }), { code: 45 });
    expect(within(screen.getByRole('region', { name: 'Destaca ara' })).getByText('Boira')).toBeTruthy();
    cleanup();
    show(weather({ visibility: 800 }), { code: 3 });
    expect(screen.queryByRole('region', { name: 'Destaca ara' })).toBeNull();
    expect(screen.getByText('Més de 2 km')).toBeTruthy();
  });

  it("els títols, en l'idioma de l'app", () => {
    show(weather({ wind_gusts_10m: 65 }), { lang: 'en' });
    expect(screen.getByRole('region', { name: 'Standing out now' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Everything else' })).toBeTruthy();
  });
});
