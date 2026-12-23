// src/components/radar/SatelliteTimeline.test.tsx
// La barra de les últimes 24 h del satèl·lit: quant fa de cada imatge, els dies i les hores del lloc, i el dia i la nit.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SatelliteTimeline } from './SatelliteTimeline';
import { TRANSLATIONS } from '../../translations';
import { placeZone } from '../../utils/placeClock';
import { satelliteHistorySteps } from '../../utils/satelliteHistory';

const CA = TRANSLATIONS.ca;
const at = (iso: string) => Date.parse(iso) / 1000;
const NOW = at('2026-12-23T16:10:00Z');
const steps = satelliteHistorySteps({ variant: 'mtg', latest: at('2026-12-23T15:50:00Z') });
const LAST = steps.length - 1;

const setup = (index: number, extra: Partial<Parameters<typeof SatelliteTimeline>[0]> = {}) => render(
  <SatelliteTimeline steps={steps} index={index} onSeek={() => {}} playing={false} onTogglePlay={() => {}} loading={false} nowSec={NOW}
    zone={placeZone('Europe/Madrid', 3600)} lat={41.4} lon={2.2} {...extra} />
);
const slider = () => screen.getByRole('slider', { name: CA.satelliteTimeline });
const track = () => screen.getByTestId('satellite-track');

describe('SatelliteTimeline', () => {
  it('l\'última imatge diu els minuts que té, i les d\'ahir, el dia i les hores', () => {
    const { unmount } = setup(LAST);
    expect(screen.getByText('16:50')).toBeInTheDocument();
    expect(screen.getByText('FA 20 MIN')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', 'Avui, 16:50, la més recent');
    unmount();
    setup(3);
    expect(slider()).toHaveAttribute('aria-valuetext', 'Ahir, 20:00, fa 21 h');
  });

  it('marca on comença avui i l\'última imatge, amb les hores del lloc', () => {
    setup(LAST);
    expect(track().querySelectorAll('[data-day-start]')).toHaveLength(1);
    // La mitjanit de Madrid, les 23:00 UTC.
    expect(steps[Number(track().querySelector<HTMLElement>('[data-day-start]')!.dataset.dayStart)]).toBe(at('2026-12-22T23:00:00Z'));
    for (const text of [CA.today, CA.timeBarLast, '18:00', '06:00']) expect(track()).toHaveTextContent(text);
  });

  it('una columna per imatge: baixa de nit i alta al migdia', () => {
    setup(LAST);
    const height = (iso: string) => parseFloat(track().querySelector<HTMLElement>(`[data-column="${steps.indexOf(at(iso))}"]`)!.style.height);
    expect(track().querySelectorAll('[data-column]')).toHaveLength(steps.length);
    expect(height('2026-12-23T12:00:00Z')).toBeGreaterThan(height('2026-12-23T08:00:00Z'));
    expect(height('2026-12-23T08:00:00Z')).toBeGreaterThan(height('2026-12-23T02:00:00Z'));
  });

  it('sense saber encara les imatges, la barra hi és però no es pot tocar', () => {
    setup(0, { steps: [] });
    expect(screen.getByText('--:--')).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.getByLabelText(CA.btnPlay)).toBeDisabled();
  });

  it('es mou amb el teclat', () => {
    const onSeek = vi.fn();
    setup(LAST, { onSeek });
    fireEvent.change(slider(), { target: { value: '5' } });
    expect(onSeek).toHaveBeenCalledWith(5);
  });
});
