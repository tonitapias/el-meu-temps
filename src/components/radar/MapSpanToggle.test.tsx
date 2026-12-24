// src/components/radar/MapSpanToggle.test.tsx
// «Radar · 6 dies» i «2 h · 24 h · 6 dies»: quin està triat es diu al lector de pantalla, i tocar l'altre el tria.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MapSpanToggle } from './MapSpanToggle';
import { TRANSLATIONS } from '../../translations';

const CA = TRANSLATIONS.ca;
const names = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('MapSpanToggle', () => {
  it('diu quin està triat i tria l\'altre; tornar a tocar el triat no fa res', () => {
    const onChange = vi.fn();
    render(<MapSpanToggle span="radar" forecast="forecast" history={false} onChange={onChange} />);
    expect(screen.getByRole('group', { name: CA.mapSpanLabel })).toBeInTheDocument();
    expect(names()).toEqual([CA.btnRadar, CA.mapSpanForecast]);
    expect(screen.getByRole('button', { name: CA.btnRadar })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: CA.btnRadar }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: CA.mapSpanForecast }));
    expect(onChange).toHaveBeenCalledWith('forecast');
  });

  it('amb un satèl·lit i sense la pluja, «2 h» i «24 h»', () => {
    const onChange = vi.fn();
    render(<MapSpanToggle span="history" forecast={null} history onChange={onChange} />);
    expect(names()).toEqual([CA.mapSpanRecent, CA.mapSpanHistory]);
    expect(screen.getByRole('button', { name: CA.mapSpanHistory })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: CA.mapSpanRecent }));
    expect(onChange).toHaveBeenCalledWith('radar');
  });

  it('amb un satèl·lit i la pluja, totes tres, i «6 dies» diu de què és la previsió', () => {
    const onChange = vi.fn();
    render(<MapSpanToggle span="radar" forecast="rain" history onChange={onChange} />);
    expect(names()).toEqual([CA.mapSpanRecent, CA.mapSpanHistory, CA.mapSpanForecast]);
    const forecast = screen.getByRole('button', { name: CA.mapSpanForecast });
    expect(forecast).toHaveAttribute('title', CA.radarTitleSubRain);
    fireEvent.click(forecast);
    expect(onChange).toHaveBeenCalledWith('rain');
  });
});
