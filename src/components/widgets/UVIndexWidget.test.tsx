// src/components/widgets/UVIndexWidget.test.tsx
// Targeta de l'índex UV del Detall: l'anell de color ha d'ocupar la part que diu la xifra, de l'inici del carril cap
// endavant. Fins a la v3.92.0 el traç es repetia i l'anell sortia gairebé ple amb qualsevol valor, també de nit.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { UVIndexWidget } from './UVIndexWidget';

afterEach(cleanup);

const STEPS = 3600;

/** Quins trossos del cercle queden pintats, com ho fa el navegador amb dasharray + dashoffset (fraccions de volta). */
const paintedArc = (uvIndex: number | null) => {
  render(<UVIndexWidget uvIndex={uvIndex} lang="ca" />);
  const ring = screen.getByTestId('uv-ring');
  const circumference = 2 * Math.PI * Number(ring.getAttribute('r'));
  const [dash, gap] = (ring.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
  const offset = Number(ring.getAttribute('stroke-dashoffset'));
  const painted: number[] = [];
  for (let i = 0; i < STEPS; i++) {
    const at = ((i + 0.5) / STEPS) * circumference;
    if ((at + offset) % (dash + gap) < dash) painted.push((i + 0.5) / STEPS);
  }
  return {
    share: painted.length / STEPS,
    first: painted[0],
    last: painted[painted.length - 1],
    hidden: ring.getAttribute('class')?.includes('text-transparent') ?? false,
  };
};

describe('UVIndexWidget — anell', () => {
  it('de nit, amb 0,0, no es pinta gens', () => {
    const arc = paintedArc(0);
    expect(screen.getByText('0,0')).toBeTruthy();
    expect(arc.share).toBe(0);
    expect(arc.hidden).toBe(true);
  });

  it.each([
    [2.4, 0.2],
    [6, 0.5],
    [9, 0.75],
    [12, 1],
    [14, 1], // alta muntanya: l'escala s'estira i l'anell queda ple, sense passar-se
  ])('amb UV %s pinta %s del carril, un sol tros des de l\'inici', (uv, fill) => {
    const arc = paintedArc(uv);
    expect(arc.hidden).toBe(false);
    expect(arc.share).toBeCloseTo(fill * 0.75, 2);
    expect(arc.first).toBeLessThan(0.001);
    expect(arc.last).toBeCloseTo(fill * 0.75, 2); // si acaba on toca, no hi ha cap tros repetit més enllà
  });

  it('sense dades no pinta l\'anell', () => {
    const arc = paintedArc(null);
    expect(screen.getByText('--')).toBeTruthy();
    expect(arc.hidden).toBe(true);
  });
});
