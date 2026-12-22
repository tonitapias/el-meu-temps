// src/components/CurrentWeather.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import CurrentWeather from './CurrentWeather';
import * as usePreferencesHook from '../hooks/usePreferences';
import { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { Language } from '../translations';
import { WeatherUnit } from '../utils/formatters';
import { REGIONAL_MODELS } from '../constants/regionalModels';
import type { AirQualityData } from '../types/weather';

const AROME_MODEL = REGIONAL_MODELS.find(m => m.id === 'AROME_HD')!;

// Mocks (la icona anota amb quin codi es pinta)
const iconCodes = vi.hoisted(() => [] as Array<number | null>);
vi.mock('./WeatherIcons', () => ({
  getWeatherIcon: (code: number | null) => {
    iconCodes.push(code);
    return <div data-testid="weather-icon">ICON</div>;
  },
  LivingIcon: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));

vi.mock('../hooks/usePreferences', () => ({
  usePreferences: vi.fn()
}));

const mockedUsePreferences = vi.mocked(usePreferencesHook.usePreferences);

// Helper per crear el mock del retorn d'acord amb la interfície real actualitzada
const createMockPrefs = (unit: WeatherUnit, lang: Language): ReturnType<typeof usePreferencesHook.usePreferences> => ({
  lang,
  setLang: vi.fn(),
  unit,
  setUnit: vi.fn(),
  favorites: [],
  addFavorite: vi.fn(),
  removeFavorite: vi.fn(),
  isFavorite: vi.fn().mockReturnValue(false),
  recents: [],
  addRecent: vi.fn()
});

const mockData: ExtendedWeatherData = {
  current: {
    temperature_2m: 20,
    apparent_temperature: 22,
    weather_code: 1,
    relative_humidity_2m: 50,
    wind_speed_10m: 10,
    time: new Date().toISOString(),
    is_day: 1,
    precipitation: 0,
    rain: 0,
    showers: 0,
    cloud_cover: 0,
    wind_gusts_10m: 15,
    visibility: 10000
  },
  daily: {
    temperature_2m_max: [25],
    temperature_2m_min: [15],
    sunrise: ['2023-01-01T07:00'],
    sunset: ['2023-01-01T18:00'],
    time: ['2023-01-01'],
    precipitation_sum: [0],
    uv_index_max: [5],
    wind_speed_10m_max: [15]
  },
  hourly: { 
    time: [], 
    temperature_2m: [], 
    precipitation: [],
    precipitation_probability: [],
    wind_speed_10m: [],
    relative_humidity_2m: []
  },
  location: { 
    name: 'Barcelona', 
    latitude: 41.38, 
    longitude: 2.17, 
    country: 'ES' 
  },
  utc_offset_seconds: 0
};

describe('CurrentWeather Component', () => {

  it('hauria de renderitzar la temperatura i la localitat', () => {
    mockedUsePreferences.mockReturnValue(createMockPrefs('C', 'ca'));

    render(
      <CurrentWeather 
        data={mockData} 
        effectiveCode={1} 
        unit="C" 
        lang="ca" 
        isFavorite={false} 
        onToggleFavorite={() => {}} 
        onShowRadar={() => {}}
       
        aqiData={null}
      />
    );

    expect(screen.getByText(/Barcelona/i)).toBeInTheDocument();
    
    // CORRECCIÓ 1: Busquem específicament el Heading principal (h1)
    // Això evita conflictes amb l'hora (ex: 20:27) o el text decoratiu de fons.
    const tempHeading = screen.getByTestId('current-temp');
    expect(tempHeading).toHaveTextContent(/20/);
    
    // CORRECCIÓ 2: Usem getAllByText per si la sensació tèrmica apareix més d'un cop (o per seguretat)
    const apparentTemp = screen.getAllByText((content: string) => content.includes('22'));
    expect(apparentTemp.length).toBeGreaterThan(0);
  });

  it('una posició rebuda (origen=gps) es mostra com a tal amb Google Maps; la meva posició, no', () => {
    mockedUsePreferences.mockReturnValue(createMockPrefs('C', 'ca'));
    const props = {
      data: mockData, effectiveCode: 1, unit: 'C' as const, lang: 'ca' as const, isFavorite: false,
      onToggleFavorite: () => {}, onShowRadar: () => {}, aqiData: null
    };

    const { rerender } = render(
      <CurrentWeather {...props} sharedPlace={{ name: 'Barcelona', latitude: 41.38123, longitude: 2.17456, origin: 'sharedPosition' }} />
    );
    expect(screen.getByText('Posició compartida')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Obre a Google Maps' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=41.38123,2.17456');

    rerender(<CurrentWeather {...props} sharedPlace={{ name: 'Barcelona', latitude: 41.38123, longitude: 2.17456, origin: 'gps' }} />);
    expect(screen.queryByText('Posició compartida')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Obre a Google Maps' })).toBeNull();
  });

  it('amb AROME HD actiu, la targeta no en repeteix el nom (és al peu de l\'evolució horària)', () => {
    mockedUsePreferences.mockReturnValue(createMockPrefs('C', 'ca'));

    const aromeData: ExtendedWeatherData = {
      ...mockData,
      current: { ...mockData.current, source: 'AROME HD' }
    };

    render(
      <CurrentWeather 
        data={aromeData} 
        effectiveCode={1} 
        unit="C" 
        lang="ca" 
        isFavorite={false} 
        onToggleFavorite={() => {}} 
        onShowRadar={() => {}}
        aqiData={null}
        activeRegionalModel={AROME_MODEL}
      />
    );

    // Des del 04/12/2026 la targeta no porta el botó «Hora a hora · AROME HD · 1,5 km ›» (era repetit: el nom del model
    // és al botó del peu de l'evolució horària) i la capçalera tampoc en posa el distintiu (B7).
    expect(screen.queryByText(/AROME HD/i)).toBeNull();
    expect(screen.queryByText('Model global')).toBeNull();
  });

  it('NO hauria de mostrar l\'etiqueta AROME si la font és global', () => {
    mockedUsePreferences.mockReturnValue(createMockPrefs('C', 'ca'));

    const globalData: ExtendedWeatherData = {
      ...mockData,
      current: { ...mockData.current, source: 'ECMWF' }
    };

    render(
      <CurrentWeather 
        data={globalData} 
        effectiveCode={1} 
        unit="C" 
        lang="ca" 
        isFavorite={false} 
        onToggleFavorite={() => {}} 
        onShowRadar={() => {}}
       
        aqiData={null}
      />
    );

    // Aquí ens assegurem que el BADGE específic (que indica font activa) no hi és.
    // El botó potser sí que hi és per activar-lo, però l'indicador d'estat no.
    // Filtrem per buscar el span del badge específicament.
    const activeBadge = screen.queryAllByText((content: string, element: Element | null) => {
      return element?.tagName.toLowerCase() === 'span' && 
             content.includes('AROME HD') && 
             element.className.includes('bg-emerald-950');
    });
    
    expect(activeBadge.length).toBe(0);
  });

  describe('el radar veu precipitació que la previsió no té (radarCode)', () => {
    const renderWith = (radarCode: number | null, lang: Language = 'ca', effectiveCode = 1) => {
      mockedUsePreferences.mockReturnValue(createMockPrefs('C', lang));
      iconCodes.length = 0;
      return render(
        <CurrentWeather data={mockData} effectiveCode={effectiveCode} radarCode={radarCode} unit="C" lang={lang} isFavorite={false}
          onToggleFavorite={() => {}} onShowRadar={() => {}} aqiData={null} />
      );
    };

    it('la icona i l\'etiqueta són les del radar, amb la marca (i l\'explicació al títol)', () => {
      renderWith(61);
      expect(iconCodes[iconCodes.length - 1]).toBe(61);
      const mark = screen.getByTitle('Ho diu el radar: la previsió no hi posa precipitació ara.');
      expect(mark).toHaveTextContent('· radar');
      expect(mark.parentElement).toHaveTextContent(/^Pluja feble · radar$/);
    });

    // El radar sol no distingeix prou la pluja moderada de la forta (vegeu utils/radarReality.ts): l'etiqueta en diu un marge.
    it('a partir de la moderada, l\'etiqueta és un marge; la icona, la del graó del radar', () => {
      for (const [code, label] of [[63, 'Pluja de feble a moderada'], [65, 'Pluja de moderada a forta'], [73, 'Nevada de feble a moderada'],
        [75, 'Nevada de moderada a forta'], [81, 'Ruixats de febles a moderats'], [82, 'Ruixats de moderats a forts'],
        [68, 'Aiguaneu feble'], [69, 'Aiguaneu'], [71, 'Nevada feble'], [80, 'Ruixats febles']] as const) {
        const { unmount } = renderWith(code);
        expect(iconCodes[iconCodes.length - 1]).toBe(code);
        expect(screen.getByTitle(/^Ho diu el radar/).parentElement?.textContent).toBe(`${label} · radar`);
        unmount();
      }
    });

    it('el marge, en els altres idiomes', () => {
      for (const [lang, label] of [['es', 'lluvia de moderada a fuerte'], ['en', 'moderate to heavy rain'], ['fr', 'pluie modérée à forte']] as const) {
        const { unmount } = renderWith(65, lang);
        expect(screen.getByText(label, { exact: false }).textContent).toBe(`${label} · radar`);
        unmount();
      }
    });

    it('si la pluja forta la diu la previsió, continua sent forta', () => {
      renderWith(null, 'ca', 65);
      expect(screen.getByText('Pluja forta')).toBeInTheDocument();
    });

    it('sense, les de la previsió i sense marca', () => {
      renderWith(null);
      expect(iconCodes[iconCodes.length - 1]).toBe(1);
      expect(screen.queryByText(/· radar/)).toBeNull();
    });
  });

  describe("avís d'aerosols (pols/partícules)", () => {
    const renderWith = (aqi: Record<string, unknown> | null, humidity = 40, precip = 0) => {
      mockedUsePreferences.mockReturnValue(createMockPrefs('C', 'ca'));
      const data: ExtendedWeatherData = {
        ...mockData,
        current: { ...mockData.current, relative_humidity_2m: humidity, precipitation: precip }
      };
      return render(
        <CurrentWeather
          data={data}
          effectiveCode={1}
          unit="C"
          lang="ca"
          isFavorite={false}
          onToggleFavorite={() => {}}
          onShowRadar={() => {}}
         
          aqiData={aqi as unknown as AirQualityData}
        />
      );
    };

    it('amb molta pols i aire sec mostra la càpsula "Calima" amb la xifra i la insígnia', () => {
      renderWith({ current: { dust: 438, pm10: 314 } });
      expect(screen.getByText('Calima')).toBeInTheDocument();
      // La unitat es mostra sense majúscules (CSS `uppercase` convertiria µg en ΜG, que sembla mg).
      const value = screen.getByText('438 µg/m³');
      expect(value).toBeInTheDocument();
      expect(value.className).toContain('normal-case');
      expect(screen.getByRole('img', { name: /Calima · 438 µg\/m³/ })).toBeInTheDocument();
    });

    it('amb PM10 alt sense pols mostra "Partícules en suspensió", no "Calima"', () => {
      renderWith({ current: { dust: 5, pm10: 213 } });
      expect(screen.getByText('Partícules en suspensió')).toBeInTheDocument();
      expect(screen.getByText('PM10 213 µg/m³')).toBeInTheDocument();
      expect(screen.queryByText(/Calima/)).not.toBeInTheDocument();
    });

    it('sense pols alta, amb aire humit, amb pluja o sense dades NO mostra cap avís', () => {
      for (const [aqi, hum, pr] of [
        [{ current: { dust: 20, pm10: 30 } }, 40, 0],
        [{ current: { dust: 438 } }, 90, 0],
        [{ current: { dust: 438 } }, 40, 1],
        [null, 40, 0],
      ] as Array<[Record<string, unknown> | null, number, number]>) {
        const { unmount } = renderWith(aqi, hum, pr);
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.queryByText(/Calima|Partícules/)).not.toBeInTheDocument();
        unmount();
      }
    });
  });
});