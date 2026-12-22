// src/components/radar/WindTimeline.test.tsx
// Barra de previsió del mapa de vent: què diu (dia, hora i vent del lloc), i que el teclat i el botó de reproduir facin el
// que toca.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { WindTimeline } from './WindTimeline';
import { TRANSLATIONS } from '../../translations';
import { placeZone } from '../../utils/placeClock';

const CA = TRANSLATIONS.ca;
// Hores del lloc: avui (dissabte) a les 15:00, i a partir d'aquí d'hora en hora fins a demà passat.
const ZONE = placeZone('Europe/Madrid', 3600);
const base = Date.parse('2026-12-19T14:00:00Z') / 1000;
const steps = Array.from({ length: 49 }, (_, k) => base + k * 3600);

const setup = (index: number, extra: Partial<Parameters<typeof WindTimeline>[0]> = {}) => {
  const onSeek = vi.fn();
  const onTogglePlay = vi.fn();
  render(
    <WindTimeline steps={steps} index={index} onSeek={onSeek} playing={false} onTogglePlay={onTogglePlay} loading={false} nowSec={base}
      zone={ZONE} mode="wind" placeWind={null} atPlace {...extra} />
  );
  return { onSeek, onTogglePlay };
};
const slider = () => screen.getByRole('slider', { name: CA.windTimeline });
const scrubber = () => screen.getByTestId('wind-scrubber');
// A partir de 640 px, tot en una fila, amb el botó d'ara a dins.
const asWide = () => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('640'), addEventListener() {}, removeEventListener() {} }));

afterEach(() => { vi.unstubAllGlobals(); });

describe('WindTimeline', () => {
  it('diu el dia i l\'hora del pas triat', () => {
    setup(0);
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 15:00`);
    expect(scrubber()).toHaveTextContent(`15:00${CA.today}`);
  });

  it('demà, a partir de mitjanit, amb el dia de la setmana', () => {
    setup(10);
    expect(screen.getByText(`${CA.tomorrow} · Dg 20`)).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.tomorrow}, 01:00`);
  });

  it('les hores i els dies són els del lloc consultat, no els del dispositiu', () => {
    // Les 15:00 de Madrid: a Tòquio, les 23:00, i una hora després ja és demà.
    setup(1, { zone: placeZone('Asia/Tokyo', 32400) });
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.tomorrow}, 00:00`);
    expect(screen.getByText(`${CA.tomorrow} · Dg 20`)).toBeInTheDocument();
    expect(screen.getByTestId('wind-track').querySelector('[data-day-start]')).toHaveAttribute('data-day-start', '1');
    cleanup();
    // A Little Rock, les 8 del matí: encara avui.
    setup(1, { zone: placeZone('America/Chicago', -21600) });
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 09:00`);
  });

  it('els dies surten a la pista, i una ratlla a cada mitjanit', () => {
    setup(0);
    const track = screen.getByTestId('wind-track');
    expect(track).toHaveTextContent('Dg 20');
    // 15:00 d'avui + 48 h: passa per dues mitjanits.
    expect(track.querySelectorAll('[data-day-start]')).toHaveLength(2);
  });

  it('el vent del lloc: una columna per hora amb dades i el valor de la que es veu', () => {
    setup(1, { placeWind: [10, 50, null, 80] });
    const columns = [...screen.getByTestId('wind-track').querySelectorAll<HTMLElement>('[data-column]')];
    expect(columns.map((c) => c.dataset.column)).toEqual(['0', '1', '3']);
    expect(columns[1].style.background).toBe('rgb(140, 198, 62)'); // 50 km/h a la paleta del vent
    expect(columns[2].style.height).toBe('100%');
    expect(screen.getByText('50 km/h')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 16:00, al lloc, 50 km/h`);
  });

  it('a l\'hora que es veu, el valor del mapa passa davant de la sèrie', () => {
    setup(1, { placeWind: [10, 8], shownWind: 11.2 });
    expect(screen.getByText('11 km/h')).toBeInTheDocument();
    expect(screen.queryByText('8 km/h')).toBeNull();
  });

  it('a la barra ampla, a sobre del valor diu d\'on és: el lloc consultat o, amb el mapa mogut, el centre', () => {
    asWide();
    setup(0, { placeWind: [10] });
    expect(screen.getByText(CA.timeBarHere)).toBeInTheDocument();
    cleanup();
    setup(0, { placeWind: [10], atPlace: false });
    expect(screen.getByText(CA.timeBarCenter)).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${CA.today}, 15:00, al centre del mapa, 10 km/h`);
  });

  it('amb el teclat (input range) es va a un altre pas', () => {
    const { onSeek } = setup(0);
    fireEvent.change(slider(), { target: { value: '5' } });
    expect(onSeek).toHaveBeenCalledWith(5);
  });

  it('a la barra ampla, el botó d\'ara torna al primer pas, i a ara no es pot prémer', () => {
    asWide();
    const { onSeek } = setup(7);
    fireEvent.click(screen.getByRole('button', { name: CA.timeBarBackToNow }));
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it('a ara, el botó d\'ara està desactivat', () => {
    asWide();
    setup(0);
    expect(screen.getByRole('button', { name: CA.timeBarBackToNow })).toBeDisabled();
  });

  it('reproduir i aturar', () => {
    const { onTogglePlay } = setup(0);
    fireEvent.click(screen.getByRole('button', { name: CA.btnPlay }));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it('en marxa, el botó diu aturar', () => {
    setup(3, { playing: true });
    expect(screen.getByRole('button', { name: CA.btnPause })).toBeInTheDocument();
  });
});
