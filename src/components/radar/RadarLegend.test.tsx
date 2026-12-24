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

// Pluja prevista a 6 dies: els colors propis, el model i l'estona, i que no és el radar.
describe('RadarLegend — pluja prevista', () => {
  beforeEach(() => { changeLanguage('ca'); });
  const renderRain = (loading = false) => {
    render(<RadarLegend showPrecip={false} showLightning={false} showRainForecast rainForecastModel="AROME HD" rainForecastPeriod="14:00–15:00" surfaceTempState="ready" surfaceTempLoading={loading} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    return screen.getByTestId('rain-forecast-legend');
  };

  it('el model i les hores que cobreix, els llindars i que és una previsió', () => {
    const legend = renderRain();
    expect(legend).toHaveTextContent('Pluja o neu previstaAROME HD · 14:00–15:00');
    expect(legend).toHaveTextContent('0,10,51251020mm/h');
    expect(legend).toHaveTextContent('Previsió del model, no la imatge del radar');
    expect(screen.queryByTestId('surface-temp-legend')).toBeNull();
  });

  it('mentre carrega no diu cap hora', () => {
    expect(renderRain(true)).toHaveTextContent('Pluja o neu previstacarregant…');
  });
});

// Mapa de vent: la llegenda diu què pinten els colors (el vent, les ratxes o el jet) i de quin model són.
describe('RadarLegend — mapa de vent', () => {
  beforeEach(() => { changeLanguage('ca'); });

  const renderWind = (mode: 'wind' | 'gusts' | 'jet') => {
    const model = mode === 'gusts' ? 'GFS' : mode === 'jet' ? 'ECMWF' : 'AROME';
    render(<RadarLegend showPrecip={false} showLightning={false} showWind windModel={model} windTime="15:00" windState="ready" windMode={mode} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
  };

  it('vent: «Vent a 10 m» i el model', () => {
    renderWind('wind');
    const legend = screen.getByTestId('wind-legend');
    expect(legend).toHaveTextContent('Vent a 10 m');
    expect(legend).toHaveTextContent('AROME · 15:00');
  });

  it('ratxes: «Ratxes a 10 m» i el model de les ratxes', () => {
    renderWind('gusts');
    const legend = screen.getByTestId('wind-legend');
    expect(legend).toHaveTextContent('Ratxes a 10 m');
    expect(legend).toHaveTextContent('GFS · 15:00');
    expect(legend).not.toHaveTextContent('Vent a 10 m');
  });

  it('jet: «Corrent en jet a 250 hPa», la seva escala de 50 a 350 km/h i què vol dir', () => {
    renderWind('jet');
    const legend = screen.getByTestId('wind-legend');
    expect(legend).toHaveTextContent('Corrent en jet a 250 hPa');
    expect(legend).toHaveTextContent('ECMWF · 15:00');
    expect(legend).toHaveTextContent('50100150200250300350km/h');
    expect(legend).toHaveTextContent("Per sota de 100 km/h no hi ha jet. On fa una corba cap a l'equador hi ha un tàlveg");
  });

  it('la llegenda del vent no porta la línia del jet', () => {
    renderWind('wind');
    expect(screen.getByTestId('wind-legend')).not.toHaveTextContent('no hi ha jet');
  });

  it('mentre llegeix una zona o una hora nova diu «carregant…», no el model i l\'hora d\'abans', () => {
    render(<RadarLegend showPrecip={false} showLightning={false} showWind windModel="AROME" windTime="15:00" windState="loading" windLoading />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const legend = screen.getByTestId('wind-legend');
    expect(legend).toHaveTextContent('Vent a 10 m· carregant…');
    expect(legend).not.toHaveTextContent('AROME');
  });
});

// Temperatura a 2 m: el model i l'hora, o «carregant…» mentre la capa llegeix una zona nova (abans hi deia el model i
// l'hora que vindrien, amb el mapa encara buit).
describe('RadarLegend — temperatura', () => {
  beforeEach(() => { changeLanguage('ca'); });

  const renderTemp = (loading: boolean) => {
    render(<RadarLegend showPrecip={false} showLightning={false} showSurfaceTemp surfaceTempModel="AROME HD" surfaceTempTime="21:00" surfaceTempState={loading ? 'loading' : 'ready'} surfaceTempLoading={loading} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
  };

  it('a punt: el model i l\'hora', () => {
    renderTemp(false);
    expect(screen.getByTestId('surface-temp-legend')).toHaveTextContent('Temperatura a 2 m· AROME HD · 21:00');
  });

  it('carregant: «carregant…»', () => {
    renderTemp(true);
    const legend = screen.getByTestId('surface-temp-legend');
    expect(legend).toHaveTextContent('Temperatura a 2 m· carregant…');
    expect(legend).not.toHaveTextContent('AROME HD');
  });

  it("a 500 hPa: el nivell, l'escala de -45 a -5 i què s'hi busca", () => {
    render(<RadarLegend showPrecip={false} showLightning={false} showSurfaceTemp surfaceTempLevel="upper" surfaceTempModel="ECMWF" surfaceTempTime="21:00" surfaceTempState="ready" />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const legend = screen.getByTestId('surface-temp-legend');
    expect(legend).toHaveTextContent('Temperatura a 500 hPa· ECMWF · 21:00');
    expect(legend).toHaveTextContent('-45-35-25-15-5');
    expect(legend).toHaveTextContent("Un nucli tancat de blau o lila és un embossament d'aire fred; el número, la temperatura del centre");
    expect(legend).not.toHaveTextContent('2 m');
    expect(legend).not.toHaveTextContent('no una mesura');
    expect(screen.queryByTestId('isotherms-legend')).toBeNull();
  });

  it("a 850 hPa: el nivell, l'escala de -20 a 30, què diu cada isoterma i que damunt de les serralades és extrapolat", () => {
    render(<RadarLegend showPrecip={false} showLightning={false} showSurfaceTemp surfaceTempLevel="mid" surfaceTempModel="ECMWF" surfaceTempTime="18:00" surfaceTempState="ready" />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const legend = screen.getByTestId('surface-temp-legend');
    expect(legend).toHaveTextContent('Temperatura a 850 hPa· ECMWF · 18:00');
    expect(legend).toHaveTextContent('-20-100102030');
    expect(screen.getByTestId('isotherms-legend')).toHaveTextContent('Isotermes-5 °Cneu a cotes baixes0 °Cneu cap als 1.000–1.300 m20 °Ccalor forta');
    expect(legend).toHaveTextContent('Damunt de les serralades altes, el 850 hPa queda sota terra i el valor hi és extrapolat');
    expect(legend).not.toHaveTextContent('500 hPa');
    expect(legend).not.toHaveTextContent('embossament');
  });
});
