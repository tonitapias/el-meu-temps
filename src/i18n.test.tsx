// src/i18n.test.ts
// El traductor del radar (substitueix i18next): les mateixes regles que en feia servir el radar.
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { changeLanguage, getLanguage, translate, useTranslation } from './i18n';
import { TRANSLATIONS } from './translations';

describe('translate', () => {
    it("llegeix la clau de l'idioma", () => {
        expect(translate('es', 'radarTitle')).toBe(TRANSLATIONS.es.radarTitle);
        expect(translate('en', 'radarTitle')).toBe(TRANSLATIONS.en.radarTitle);
    });

    it('si la clau no hi és, el valor per defecte; si tampoc, la clau', () => {
        expect(translate('fr', 'claueInexistent', 'Per defecte')).toBe('Per defecte');
        expect(translate('fr', 'claueInexistent', { defaultValue: 'Amb {{x}}', x: 3 })).toBe('Amb 3');
        expect(translate('fr', 'claueInexistent')).toBe('claueInexistent');
    });

    it('el diccionari mana sobre el valor per defecte (com i18next)', () => {
        expect(translate('en', 'radarTitle', 'RADAR METEOROLÒGIC')).toBe(TRANSLATIONS.en.radarTitle);
    });

    it('interpola {{nom}} i deixa igual el que no rep', () => {
        expect(translate('ca', 'radarFrameValue', { time: '19:20', n: 42 })).toBe('19:20, fa 42 min');
        expect(translate('en', 'animFrameAge', { n: 7 })).toBe('7 MIN AGO');
        expect(translate('ca', 'radarFrameValue', { time: '19:20' })).toBe('19:20, fa {{n}} min');
    });

    it('plural amb count: _one / _other segons l\'idioma (en francès, 0 és singular)', () => {
        const opts = (count: number) => ({ count, defaultValue_one: 'x', defaultValue_other: 'y' });
        expect(translate('ca', 'layersActiveCount', opts(1))).toBe('1 capa activa');
        expect(translate('ca', 'layersActiveCount', opts(3))).toBe('3 capes actives');
        expect(translate('ca', 'layersActiveCount', opts(0))).toBe('0 capes actives');
        expect(translate('fr', 'layersActiveCount', opts(0))).toBe('0 couche active');
        expect(translate('en', 'layersActiveCount', opts(2))).toBe('2 active layers');
    });

    it('plural sense clau al diccionari: defaultValue_one / defaultValue_other', () => {
        const opts = (count: number) => ({ count, defaultValue_one: '{{count}} cosa', defaultValue_other: '{{count}} coses' });
        expect(translate('ca', 'pluralInexistent', opts(1))).toBe('1 cosa');
        expect(translate('ca', 'pluralInexistent', opts(5))).toBe('5 coses');
    });
});

describe('useTranslation', () => {
    afterEach(() => { changeLanguage('ca'); });

    it("es torna a pintar quan l'app canvia d'idioma", () => {
        changeLanguage('ca');
        const Probe = () => {
            const { t, lang } = useTranslation();
            return <span data-testid="probe">{lang}:{t('radarTitle')}</span>;
        };
        render(<Probe />);
        expect(screen.getByTestId('probe').textContent).toBe(`ca:${TRANSLATIONS.ca.radarTitle}`);
        act(() => { changeLanguage('fr'); });
        expect(getLanguage()).toBe('fr');
        expect(screen.getByTestId('probe').textContent).toBe(`fr:${TRANSLATIONS.fr.radarTitle}`);
    });
});
