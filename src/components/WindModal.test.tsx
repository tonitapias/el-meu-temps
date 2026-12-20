// src/components/WindModal.test.tsx
// El botó «Mapa de vent» del detall del vent: obre el mapa de vent (per sobre del detall). Només hi és si qui obre el
// detall sap obrir el mapa.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import WindModal from './WindModal';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';

// 48 hores des de l'hora d'ara, amb vent i ratxes.
const makeWeather = (): ExtendedWeatherData => {
  const time = Array.from({ length: 48 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 20, 12 + i));
    return d.toISOString().slice(0, 16);
  });
  return {
    current: { time: '2026-12-20T12:00', wind_speed_10m: 18, wind_gusts_10m: 35, wind_direction_10m: 300 },
    hourly: {
      time,
      wind_speed_10m: time.map((_, i) => 15 + (i % 6)),
      wind_gusts_10m: time.map((_, i) => 30 + (i % 6)),
      wind_direction_10m: time.map(() => 300),
    },
  } as unknown as ExtendedWeatherData;
};

afterEach(cleanup);

describe('WindModal → «Mapa de vent»', () => {
  it('el botó obre el mapa de vent', () => {
    const onOpenMap = vi.fn();
    render(<WindModal weatherData={makeWeather()} onClose={() => {}} onOpenMap={onOpenMap} lang="ca" />);
    const button = screen.getByRole('button', { name: 'Mapa de vent' });
    expect(button).toHaveAccessibleDescription('Com bufa al voltant · previsió 6 dies');
    fireEvent.click(button);
    expect(onOpenMap).toHaveBeenCalledTimes(1);
  });

  it('als quatre idiomes', () => {
    const names = { ca: 'Mapa de vent', es: 'Mapa de viento', en: 'Wind map', fr: 'Carte du vent' } as const;
    for (const [lang, name] of Object.entries(names)) {
      const { unmount } = render(<WindModal weatherData={makeWeather()} onClose={() => {}} onOpenMap={() => {}} lang={lang as keyof typeof names} />);
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
      unmount();
    }
  });

  it('sense qui obri el mapa, no hi ha botó', () => {
    render(<WindModal weatherData={makeWeather()} onClose={() => {}} lang="ca" />);
    expect(screen.queryByRole('button', { name: 'Mapa de vent' })).toBeNull();
  });
});
