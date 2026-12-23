import { describe, expect, it } from 'vitest';
import { forecastDayLabel, pastDayLabel } from './forecastDayLabel';
import { placeZone } from './placeClock';

const at = (iso: string) => Date.parse(iso) / 1000;
const label = (iso: string, nowIso: string, zone: ReturnType<typeof placeZone>) => forecastDayLabel(at(iso), at(nowIso), 'ca', 'Avui', 'Demà', zone);

describe('pastDayLabel', () => {
  const past = (iso: string, nowIso: string) => pastDayLabel(at(iso), at(nowIso), 'ca', 'Avui', 'Ahir', placeZone('Europe/Madrid', 3600));

  it('avui, ahir i, més enrere, el dia de la setmana, pel calendari del lloc', () => {
    expect(past('2026-12-22T23:10:00Z', '2026-12-23T16:00:00Z')).toBe('Avui');
    expect(past('2026-12-22T22:50:00Z', '2026-12-23T16:00:00Z')).toBe('Ahir');
    expect(past('2026-12-21T12:00:00Z', '2026-12-23T16:00:00Z')).toMatch(/21/);
  });
});

describe('forecastDayLabel', () => {
  const madrid = placeZone('Europe/Madrid', 3600);
  const now = '2026-12-19T21:00:00Z'; // les 22 h a Madrid

  it('avui i demà, amb les paraules traduïdes', () => {
    expect(label('2026-12-19T22:00:00Z', now, madrid)).toBe('Avui');
    expect(label('2026-12-19T23:00:00Z', now, madrid)).toBe('Demà');
  });

  it('més enllà, el dia de la setmana i el número', () => {
    expect(label('2026-12-22T11:00:00Z', now, madrid)).toMatch(/^dt\.?,? 22$/);
  });

  it('el dia canvia a la mitjanit del lloc, no a la del dispositiu', () => {
    // A Tòquio ja són les 6 del matí del 20; a Los Angeles, la 1 de la tarda del 19.
    const tokyo = placeZone('Asia/Tokyo', 32400), losAngeles = placeZone('America/Los_Angeles', -28800);
    expect(label('2026-12-19T23:00:00Z', now, tokyo)).toBe('Avui');
    expect(label('2026-12-20T07:00:00Z', now, losAngeles)).toBe('Avui');
    expect(label('2026-12-20T08:00:00Z', now, losAngeles)).toBe('Demà');
  });
});
