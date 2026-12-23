// src/components/radar/TemperatureTimeline.test.tsx
// Barra de la temperatura a 6 dies: el valor i els colors del mapa a cada hora, i les hores dels dies. El que comparteix amb
// la del vent (dies, teclat, reproduir) és a WindTimeline.test.tsx.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TemperatureTimeline } from './TemperatureTimeline';
import { TRANSLATIONS } from '../../translations';
import { placeZone } from '../../utils/placeClock';
import { surfaceTempRgb } from '../../utils/surfaceTemperature';

const CA = TRANSLATIONS.ca;
const ZONE = placeZone('Europe/Madrid', 3600);
const base = Date.parse('2026-12-19T14:00:00Z') / 1000;
const steps = Array.from({ length: 49 }, (_, k) => base + k * 3600);

const setup = (index: number, extra: Partial<Parameters<typeof TemperatureTimeline>[0]> = {}) => render(
  <TemperatureTimeline steps={steps} index={index} onSeek={() => {}} playing={false} onTogglePlay={() => {}} loading={false} nowSec={base}
    zone={ZONE} atPlace level="surface" unit="C" placeTemps={null} {...extra} />
);
const slider = () => screen.getByRole('slider', { name: CA.temperatureTimeline });
const columns = () => [...screen.getByTestId('temperature-track').querySelectorAll<HTMLElement>('[data-column]')];

describe('TemperatureTimeline', () => {
  it('una columna per hora amb dades, amb el color del mapa, i el valor de la que es veu', () => {
    setup(1, { placeTemps: [4, 12.4, null, 20] });
    expect(columns().map((c) => c.dataset.column)).toEqual(['0', '1', '3']);
    expect(columns()[1].style.background).toBe(`rgb(${surfaceTempRgb(12.4).join(', ')})`);
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 16:00, al lloc, 12°`);
  });

  it('en alçada, els colors d\'aquell nivell', () => {
    setup(0, { level: 'upper', placeTemps: [-28] });
    expect(columns()[0].style.background).toBe(`rgb(${surfaceTempRgb(-28, 'upper').join(', ')})`);
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 15:00, al lloc, -28°`);
  });

  it('el que diu el mapa passa davant de la sèrie, amb la unitat de l\'app', () => {
    setup(0, { placeTemps: [10], shownTemp: 20, unit: 'F', atPlace: false });
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 15:00, al centre del mapa, 68°`);
  });

  it('si l\'hora més propera a la d\'ara ja és de l\'endemà, la pista no en diu «avui»', () => {
    // A les 23:35 de Madrid, la barra comença a les 00:00.
    const now = Date.parse('2026-12-19T22:35:00Z') / 1000;
    const from = Date.parse('2026-12-19T23:00:00Z') / 1000;
    setup(0, { nowSec: now, steps: Array.from({ length: 24 }, (_, k) => from + k * 3600) });
    const track = screen.getByTestId('temperature-track');
    expect(track).not.toHaveTextContent(CA.today);
    expect(track).toHaveTextContent('Dg 20');
  });
});
