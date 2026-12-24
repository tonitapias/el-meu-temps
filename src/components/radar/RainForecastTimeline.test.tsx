// src/components/radar/RainForecastTimeline.test.tsx
// Barra de la pluja prevista a 6 dies: el valor i els colors del mapa a cada hora. El que comparteix amb la del vent (dies,
// teclat, reproduir) és a WindTimeline.test.tsx.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RainForecastTimeline } from './RainForecastTimeline';
import { TRANSLATIONS } from '../../translations';
import { placeZone } from '../../utils/placeClock';
import { rainForecastColor } from '../../utils/rainForecast';

const CA = TRANSLATIONS.ca;
const ZONE = placeZone('Europe/Madrid', 3600);
const base = Date.parse('2026-12-19T14:00:00Z') / 1000;
const steps = Array.from({ length: 49 }, (_, k) => base + k * 3600);

const setup = (index: number, extra: Partial<Parameters<typeof RainForecastTimeline>[0]> = {}) => render(
  <RainForecastTimeline steps={steps} index={index} onSeek={() => {}} playing={false} onTogglePlay={() => {}} loading={false} nowSec={base}
    zone={ZONE} atPlace theme="dark" placeRain={null} {...extra} />
);
const value = () => screen.getByRole('slider', { name: CA.rainForecastTimeline }).getAttribute('aria-valuetext');
const columns = () => [...screen.getByTestId('rain-track').querySelectorAll<HTMLElement>('[data-column]')];

describe('RainForecastTimeline', () => {
  it('una columna per hora amb dades, del color del mapa; les hores seques, grises i baixes', () => {
    setup(1, { placeRain: [0, 1.24, null, 12.3] });
    expect(columns().map((c) => c.dataset.column)).toEqual(['0', '1', '3']);
    expect(columns()[1].style.background).toBe(rainForecastColor(1.24, 'dark'));
    expect(columns()[0].style.background).toBe('rgb(71, 85, 105)');
    expect(parseFloat(columns()[0].style.height)).toBeLessThan(parseFloat(columns()[1].style.height));
    expect(value()).toBe(`${CA.today}, 16:00, al lloc, 1,2 mm/h`);
  });

  it('sense pluja, «Sec»; amb molta, sense decimals', () => {
    setup(0, { placeRain: [0.04, 12.3] });
    expect(value()).toBe(`${CA.today}, 15:00, al lloc, ${CA.timeBarDry}`);
  });

  it('el que diu el mapa passa davant de la sèrie, i sobre un mapa clar els colors són els seus', () => {
    setup(0, { placeRain: [3], shownRain: 12.3, theme: 'light', atPlace: false });
    expect(value()).toBe(`${CA.today}, 15:00, al centre del mapa, 12 mm/h`);
    expect(columns()[0].style.background).toBe(rainForecastColor(3, 'light'));
  });
});
