// src/components/radar/MapSpanToggle.test.tsx
// «Radar · 6 dies»: quin està triat es diu al lector de pantalla, i tocar l'altre el tria.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MapSpanToggle } from './MapSpanToggle';
import { TRANSLATIONS } from '../../translations';

const CA = TRANSLATIONS.ca;

describe('MapSpanToggle', () => {
  it('diu quin està triat i tria l\'altre; tornar a tocar el triat no fa res', () => {
    const onChange = vi.fn();
    render(<MapSpanToggle span="radar" onChange={onChange} />);
    expect(screen.getByRole('group', { name: CA.mapSpanLabel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CA.btnRadar })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: CA.btnRadar }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: CA.mapSpanForecast }));
    expect(onChange).toHaveBeenCalledWith('forecast');
  });
});
