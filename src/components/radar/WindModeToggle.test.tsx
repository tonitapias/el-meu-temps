// src/components/radar/WindModeToggle.test.tsx
// Vent o ratxes: quin està triat es diu al lector de pantalla, i tocar l'altre el tria.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WindModeToggle } from './WindModeToggle';
import { TRANSLATIONS } from '../../translations';

const CA = TRANSLATIONS.ca;

describe('WindModeToggle', () => {
  it('diu quin està triat', () => {
    render(<WindModeToggle mode="wind" onChange={() => {}} />);
    expect(screen.getByRole('group', { name: CA.windModeLabel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CA.windModeWind })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: CA.windModeGusts })).toHaveAttribute('aria-pressed', 'false');
  });

  it('tocar «Ratxes» les tria; tornar a tocar el triat no fa res', () => {
    const onChange = vi.fn();
    render(<WindModeToggle mode="wind" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: CA.windModeWind }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: CA.windModeGusts }));
    expect(onChange).toHaveBeenCalledWith('gusts');
  });
});
