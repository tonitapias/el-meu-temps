// src/components/dashboard/DashboardModals.test.tsx
// El radar i el vent reben el lloc consultat i el seu fus: sense el fus, el mapa diria les hores del dispositiu.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DashboardModals } from './DashboardModals';
import { TRANSLATIONS } from '../../translations';

const ctx = vi.hoisted(() => ({ weatherData: {} as Record<string, unknown>, modals: {} as Record<string, unknown> }));
vi.mock('../../context/AppContext', () => ({
  useAppContext: () => ({
    state: { weatherData: ctx.weatherData, aqiData: null, calculations: {}, sharedPlace: null, loading: false },
    actions: new Proxy({}, { get: () => () => {} }), flags: { lang: 'ca' }, t: TRANSLATIONS.ca
  }),
  useModals: () => ctx.modals
}));
vi.mock('../RadarModal', () => ({ default: (props: Record<string, unknown>) => <output data-testid="radar">{JSON.stringify(props)}</output> }));

// Tancats, com els deixa useViewState: sense el null, aquests dos s'obren sense dades i, si es carreguen abans que el radar, fallen.
const CLOSED = { selectedDayIndex: null, planetModal: null };

describe('DashboardModals', () => {
  it('obre el radar i el vent al lloc consultat, amb el seu fus', async () => {
    ctx.weatherData = { location: { latitude: 34.73, longitude: -92.23 }, timezone: 'America/Chicago', utc_offset_seconds: -21600 };
    for (const [modals, initialView] of [[{ showRadar: true }, 'radar'], [{ showWindMap: true }, 'wind']] as const) {
      ctx.modals = { ...CLOSED, ...modals };
      const { unmount } = render(<DashboardModals />);
      expect(JSON.parse((await screen.findByTestId('radar')).textContent ?? '')).toEqual({
        lat: 34.73, lon: -92.23, initialView, timezone: 'America/Chicago', utcOffsetSec: -21600
      });
      unmount();
    }
  });
});
