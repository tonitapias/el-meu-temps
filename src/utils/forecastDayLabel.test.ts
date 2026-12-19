import { describe, expect, it } from 'vitest';
import { forecastDayLabel } from './forecastDayLabel';

// Hores locals: el rètol va per dies del mòbil, com la barra de previsió del vent.
const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).getTime() / 1000;

describe('forecastDayLabel', () => {
  const now = at(2026, 12, 19, 22);

  it('avui i demà, amb les paraules traduïdes', () => {
    expect(forecastDayLabel(at(2026, 12, 19, 23), now, 'ca', 'Avui', 'Demà')).toBe('Avui');
    expect(forecastDayLabel(at(2026, 12, 20, 0), now, 'ca', 'Avui', 'Demà')).toBe('Demà');
  });

  it('més enllà, el dia de la setmana i el número', () => {
    const label = forecastDayLabel(at(2026, 12, 22, 12), now, 'ca', 'Avui', 'Demà');
    expect(label).toContain('22');
    expect(label).not.toBe('Avui');
  });
});
