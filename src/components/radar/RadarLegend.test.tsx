// src/components/radar/RadarLegend.test.tsx
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { changeLanguage } from '../../i18n';
import { RadarLegend } from './RadarLegend';

// Isobares en superfície (hPa) i en alçada (isohipses de 500 hPa, en dam): la llegenda diu què es veu al mapa.
describe('RadarLegend — isobares i isohipses', () => {
  beforeEach(() => { changeLanguage('ca'); });

  // Comença plegada (un botó): s'obre per veure-la sencera.
  const renderIsobars = (upper: boolean) => {
    render(<RadarLegend showPrecip={false} showLightning={false} showIsobars isobarStep={4} isobarTime="15:00" isobarState="ready" isobarUpper={upper} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
  };

  it('en superfície: isobares cada 4 hPa i la pressió al centre', () => {
    renderIsobars(false);
    const legend = screen.getByTestId('isobars-legend');
    expect(legend).toHaveTextContent('Isobares');
    expect(legend).toHaveTextContent('ECMWF · 15:00');
    expect(legend).toHaveTextContent('cada 4 hPa · la gruixuda, cada 20');
    expect(legend).toHaveTextContent('pressió al centre');
    expect(legend).not.toHaveTextContent('dam');
  });

  it('en alçada: isohipses de 500 hPa cada 4 dam i l’alçada al centre', () => {
    renderIsobars(true);
    const legend = screen.getByTestId('isobars-legend');
    expect(legend).toHaveTextContent('Isohipses 500 hPa');
    expect(legend).toHaveTextContent('cada 4 dam · la gruixuda, cada 20');
    expect(legend).toHaveTextContent('alçada al centre');
    expect(legend).not.toHaveTextContent('pressió al centre');
  });

  it('en anglès, H i L', () => {
    changeLanguage('en');
    renderIsobars(true);
    const legend = screen.getByTestId('isobars-legend');
    expect(legend).toHaveTextContent('500 hPa heights');
    expect(legend).toHaveTextContent('H high');
    expect(legend).toHaveTextContent('L low');
  });
});
