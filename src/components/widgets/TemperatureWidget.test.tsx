// src/components/widgets/TemperatureWidget.test.tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TemperatureWidget } from './TemperatureWidget';
import type { Language } from '../../translations';
import type { ExtendedWeatherData } from '../../types/weatherLogicTypes';

// 8 hores que canvien `perHour` graus cada hora, amb l'ara a la primera. Al juny no hi toca la correcció d'inversió.
const renderWidget = (perHour: number, lang: Language = 'ca') => {
    const time = Array.from({ length: 8 }, (_, i) => `2026-06-10T${10 + i}:00`);
    const temps = time.map((_, i) => 22 + perHour * i);
    const all = (v: number) => time.map(() => v);
    const weatherData = {
        current: { time: time[0], temperature_2m: 22, apparent_temperature: 22, relative_humidity_2m: 55, wind_speed_10m: 8, is_day: 1 },
        hourly: { time, temperature_2m: temps, apparent_temperature: temps, relative_humidity_2m: all(55), wind_speed_10m: all(8), is_day: all(1) },
        daily: { time: ['2026-06-10'], temperature_2m_max: [30], temperature_2m_min: [14] },
        location: { name: 'Girona', latitude: 41.98, longitude: 2.82 },
    } as unknown as ExtendedWeatherData;
    return render(<TemperatureWidget weatherData={weatherData} unit="C" lang={lang} />);
};

// Per sota de 360 px, l'etiqueta sencera sortia de la targeta en els quatre idiomes.
describe('TemperatureWidget — etiqueta de tendència', () => {
    it.each<[Language, number, string, string]>([
        ['ca', -1, 'Baixant · ', '-3° en 3 h'],
        ['es', 1, 'Subiendo · ', '+3° en 3 h'],
        ['en', -1, 'Falling · ', '-3° in 3 h'],
        ['fr', 1, 'En hausse · ', '+3° en 3 h'],
    ])('%s: la paraula s\'amaga per sota de 360 px i la xifra es veu sempre', (lang, perHour, word, delta) => {
        renderWidget(perHour, lang);
        const label = screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === word + delta);
        const wordEl = label.querySelector('span');
        expect(wordEl?.textContent).toBe(word);
        expect(wordEl?.className).toBe('hidden min-[360px]:inline');
    });

    it('sense canvi, «Estable» es veu a qualsevol amplada', () => {
        renderWidget(0);
        expect(screen.getByText('Estable').className).not.toContain('hidden');
    });
});
