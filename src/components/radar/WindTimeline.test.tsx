// src/components/radar/WindTimeline.test.tsx
// Barra de previsió del mapa de vent: què diu (dia i hora), i que el teclat, el botó d'ara i el de reproduir facin
// el que toca.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WindTimeline } from './WindTimeline';
import { TRANSLATIONS } from '../../translations';

const CA = TRANSLATIONS.ca;
// Hores locals del mòbil: avui a les 15:00, i a partir d'aquí d'hora en hora fins a demà passat.
const base = new Date(2026, 11, 19, 15, 0, 0).getTime() / 1000;
const steps = Array.from({ length: 49 }, (_, k) => base + k * 3600);
const formatTime = (ts?: number | null) => {
  if (!ts) return '--:--';
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const setup = (index: number, extra: Partial<Parameters<typeof WindTimeline>[0]> = {}) => {
  const onSeek = vi.fn();
  const onTogglePlay = vi.fn();
  render(
    <WindTimeline steps={steps} index={index} onSeek={onSeek} playing={false} onTogglePlay={onTogglePlay} loading={false} nowSec={base} formatTime={formatTime} {...extra} />
  );
  return { onSeek, onTogglePlay };
};

describe('WindTimeline', () => {
  it('diu el dia i l\'hora del pas triat', () => {
    setup(0);
    expect(screen.getByText(CA.today)).toBeInTheDocument();
    expect(screen.getByText('15:00')).toBeInTheDocument();
  });

  it('demà, a partir de mitjanit', () => {
    setup(10);
    expect(screen.getByText(CA.tomorrow)).toBeInTheDocument();
    expect(screen.getByText('01:00')).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: CA.windTimeline })).toHaveAttribute('aria-valuetext', `${CA.tomorrow}, 01:00`);
  });

  it('amb el teclat (input range) es va a un altre pas', () => {
    const { onSeek } = setup(0);
    fireEvent.change(screen.getByRole('slider', { name: CA.windTimeline }), { target: { value: '5' } });
    expect(onSeek).toHaveBeenCalledWith(5);
  });

  it('el botó d\'ara torna al primer pas, i a ara no es pot prémer', () => {
    const { onSeek } = setup(7);
    fireEvent.click(screen.getByRole('button', { name: CA.windNow }));
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it('a ara, el botó d\'ara està desactivat', () => {
    setup(0);
    expect(screen.getByRole('button', { name: CA.windNow })).toBeDisabled();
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

  it('una marca a la línia a cada canvi de dia', () => {
    setup(0);
    // 15:00 d'avui + 48 h: passa per dues mitjanits.
    expect(screen.getByTestId('wind-progress').querySelectorAll('.w-px')).toHaveLength(2);
  });
});
