import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import TabBar from './TabBar';
import { TRANSLATIONS } from '../../translations';
import type { DashboardTab } from './dashboardTabs';

const renderBar = (active: DashboardTab = 'now', mounted: DashboardTab[] = ['now'], lang: keyof typeof TRANSLATIONS = 'ca') => {
    const onSelect = vi.fn();
    const onRadar = vi.fn();
    const onWind = vi.fn();
    render(<TabBar active={active} mounted={new Set(mounted)} onSelect={onSelect} onRadar={onRadar} onWind={onWind} strings={TRANSLATIONS[lang].tabs} />);
    return { onSelect, onRadar, onWind };
};

describe('TabBar → patró de pestanyes d\'ARIA', () => {
    it('un tablist amb nom i quatre pestanyes, en ordre; la seleccionada és l\'única del Tab', () => {
        renderBar('forecast', ['now', 'forecast']);
        const list = screen.getByRole('tablist', { name: 'Seccions del temps' });
        const tabs = within(list).getAllByRole('tab');
        expect(tabs.map((tab) => tab.textContent)).toEqual(['Ara', 'Previsió', 'Detall', 'Cel']);
        expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
        expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1, -1]);
    });

    it('aria-controls només apunta a panells que existeixen', () => {
        renderBar('now', ['now', 'sky']);
        const [now, forecast, detail, sky] = screen.getAllByRole('tab');
        expect(now.getAttribute('aria-controls')).toBe('dashboard-panel-now');
        expect(sky.getAttribute('aria-controls')).toBe('dashboard-panel-sky');
        expect(forecast.hasAttribute('aria-controls')).toBe(false);
        expect(detail.hasAttribute('aria-controls')).toBe(false);
    });

    it('fletxes (amb volta), Inici i Fi activen la pestanya i hi porten el focus', () => {
        const { onSelect } = renderBar('now');
        const tabs = screen.getAllByRole('tab');
        fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
        expect(onSelect).toHaveBeenLastCalledWith('forecast');
        expect(document.activeElement).toBe(tabs[1]);
        fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
        expect(onSelect).toHaveBeenLastCalledWith('sky');
        expect(document.activeElement).toBe(tabs[3]);
        fireEvent.keyDown(tabs[3], { key: 'ArrowRight' });
        expect(onSelect).toHaveBeenLastCalledWith('now');
        fireEvent.keyDown(tabs[1], { key: 'End' });
        expect(onSelect).toHaveBeenLastCalledWith('sky');
        fireEvent.keyDown(tabs[2], { key: 'Home' });
        expect(onSelect).toHaveBeenLastCalledWith('now');
        onSelect.mockClear();
        fireEvent.keyDown(tabs[0], { key: 'Enter' });
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('el clic activa la pestanya', () => {
        const { onSelect } = renderBar('now');
        fireEvent.click(screen.getByRole('tab', { name: 'Detall' }));
        expect(onSelect).toHaveBeenCalledWith('detail');
    });

    it('el Radar és un botó fora del tablist que obre el radar', () => {
        const { onRadar, onSelect } = renderBar('now');
        const radar = screen.getByRole('button', { name: 'Obre el radar' });
        expect(screen.getByRole('tablist').contains(radar)).toBe(false);
        fireEvent.click(radar);
        expect(onRadar).toHaveBeenCalledTimes(1);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('el Radar diu què hi ha a dins: a dalt es veu sota el nom; a baix només el llegeix el lector de pantalla', () => {
        const props = { active: 'now' as const, mounted: new Set<DashboardTab>(['now']), onSelect: () => {}, onRadar: () => {}, onWind: () => {}, strings: TRANSLATIONS.ca.tabs };
        const description = () => {
            const radar = screen.getByRole('button', { name: 'Obre el radar' });
            return document.getElementById(radar.getAttribute('aria-describedby') ?? '');
        };

        const bottom = render(<TabBar {...props} />);
        expect(description()?.textContent).toBe('Pluja, llamps, satèl·lit i més capes');
        expect(description()?.className).toContain('sr-only');
        bottom.unmount();

        render(<TabBar {...props} placement="top" />);
        expect(description()?.textContent).toBe('Pluja, llamps, satèl·lit i més capes');
        expect(description()?.className).not.toContain('sr-only');
        for (const lang of ['es', 'en', 'fr'] as const) expect(TRANSLATIONS[lang].tabs.radarSub).not.toBe(TRANSLATIONS.ca.tabs.radarSub);
    });

    it('el Vent és un botó germà del Radar, fora del tablist, que obre el mapa de vent', () => {
        const { onRadar, onWind, onSelect } = renderBar('now');
        const wind = screen.getByRole('button', { name: 'Obre el mapa de vent' });
        expect(wind.textContent).toContain('Vent');
        expect(screen.getByRole('tablist').contains(wind)).toBe(false);
        // Just després del Radar: els dos mapes van junts, al final de la barra.
        const radar = screen.getByRole('button', { name: 'Obre el radar' });
        expect(radar.compareDocumentPosition(wind) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        fireEvent.click(wind);
        expect(onWind).toHaveBeenCalledTimes(1);
        expect(onRadar).not.toHaveBeenCalled();
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('el Vent diu de quan és: a dalt sota el nom, a baix per al lector de pantalla; per sota de 360 px no surt', () => {
        const props = { active: 'now' as const, mounted: new Set<DashboardTab>(['now']), onSelect: () => {}, onRadar: () => {}, onWind: () => {}, strings: TRANSLATIONS.ca.tabs };
        const wind = () => screen.getByRole('button', { name: 'Obre el mapa de vent' });
        const description = () => document.getElementById(wind().getAttribute('aria-describedby') ?? '');

        const bottom = render(<TabBar {...props} />);
        expect(description()?.textContent).toBe('Previsió 6 dies');
        expect(description()?.className).toContain('sr-only');
        // Amagat de base i visible a partir de 360 px (el modal del radar hi porta la pestanya Vent per sota).
        expect(wind().className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'min-[360px]:flex']));
        bottom.unmount();

        render(<TabBar {...props} placement="top" />);
        expect(description()?.textContent).toBe('Previsió 6 dies');
        expect(description()?.className).not.toContain('sr-only');
        expect(wind().className.split(' ')).not.toContain('hidden');
        for (const lang of ['es', 'en', 'fr'] as const) {
            expect(TRANSLATIONS[lang].tabs.windAria).not.toBe(TRANSLATIONS.ca.tabs.windAria);
            expect(TRANSLATIONS[lang].tabs.windSub).toBe(TRANSLATIONS[lang].windTabSub);
        }
    });

    it('cada pestanya porta la icona dins d\'una pantalleta de la mida de les miniatures; només la triada s\'encén', () => {
        renderBar('detail', ['detail']);
        const screens = screen.getAllByRole('tab').map((tab) => tab.querySelector('svg')!.parentElement!);
        const thumb = screen.getByRole('button', { name: 'Obre el radar' }).querySelector('span')!;
        const size = (el: Element) => el.className.split(' ').filter((c) => /^(\S+:)?(h|w)-/.test(c)).sort();
        for (const s of screens) {
            expect(s.getAttribute('aria-hidden')).toBe('true');
            expect(size(s)).toEqual(size(thumb));
        }
        expect(screens.map((s) => s.className.includes('bg-[#0b2236]'))).toEqual([false, false, true, false]);
    });

    it('a baix, el nom de la pestanya té la línia de 12 px dels botons dels mapes (amb text-xs quedava 4 px més amunt)', () => {
        renderBar();
        const classes = screen.getAllByRole('tab')[0].className.split(' ');
        expect(classes).toContain('leading-none');
        expect(classes.filter((c) => /(^|:)text-xs$/.test(c))).toEqual([]);
    });

    it('a baix (mòbil) va a <body>, fixa; a dalt (escriptori) es queda al seu lloc, enganxada', () => {
        const props = { active: 'now' as const, mounted: new Set<DashboardTab>(['now']), onSelect: () => {}, onRadar: () => {}, onWind: () => {}, strings: TRANSLATIONS.ca.tabs };
        const bottom = render(<div data-testid="host-bottom"><TabBar {...props} /></div>);
        const bottomBar = screen.getByRole('tablist').parentElement!.parentElement!;
        expect(screen.getByTestId('host-bottom').contains(bottomBar)).toBe(false);
        expect(bottomBar.className).toContain('fixed');
        bottom.unmount();

        render(<div data-testid="host-top"><TabBar {...props} placement="top" /></div>);
        const topBar = screen.getByRole('tablist').parentElement!.parentElement!;
        expect(screen.getByTestId('host-top').contains(topBar)).toBe(true);
        expect(topBar.className).toContain('sticky');
        // El mateix patró: les quatre pestanyes, i el Radar i el Vent fora del tablist.
        expect(screen.getAllByRole('tab')).toHaveLength(4);
        expect(screen.getByRole('tablist').contains(screen.getByRole('button', { name: 'Obre el radar' }))).toBe(false);
        expect(screen.getByRole('tablist').contains(screen.getByRole('button', { name: 'Obre el mapa de vent' }))).toBe(false);
    });

    it('els noms als quatre idiomes', () => {
        const names = (lang: keyof typeof TRANSLATIONS) => {
            const { unmount } = render(
                <TabBar active="now" mounted={new Set(['now'])} onSelect={() => {}} onRadar={() => {}} onWind={() => {}} strings={TRANSLATIONS[lang].tabs} />
            );
            const text = screen.getAllByRole('tab').map((tab) => tab.textContent);
            unmount();
            return text;
        };
        expect(names('es')).toEqual(['Ahora', 'Previsión', 'Detalle', 'Cielo']);
        expect(names('en')).toEqual(['Now', 'Forecast', 'Details', 'Sky']);
        expect(names('fr')).toEqual(['Actuel', 'Prévision', 'Détails', 'Ciel']);
    });
});
