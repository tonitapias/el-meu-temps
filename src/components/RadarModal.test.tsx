// src/components/RadarModal.test.tsx
// Obrir i tancar el radar en dos temps (INP): el mapa es munta després del primer pintat, i en tancar primer
// s'amaga el modal i després es desmunta. I Radar i Vent, que són el mateix mapa: a partir de 360 px cada un té el seu
// botó a la barra i el modal s'obre en el triat; per sota (o sense matchMedia, com a jsdom) hi ha les dues pestanyes.
// El mapa és fals: aquí només compta el modal.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import RadarModal from './RadarModal';
import { useModalHistory } from '../hooks/useModalHistory';
import { TRANSLATIONS } from '../translations';

// Els textos que veu l'usuari, en català (l'idioma per defecte del radar, src/i18n.ts).
const CA = TRANSLATIONS.ca;

const mapMounts = vi.hoisted(() => ({ count: 0 }));
vi.mock('./RadarMap', async () => {
  const { useEffect } = await import('react');
  return {
    default: function FakeRadarMap({ view }: { view: string }) {
      useEffect(() => { mapMounts.count++; }, []);
      return <div data-testid="radar-map" data-view={view} />;
    }
  };
});

const nextPaint = async () => {
  // Un frame (rAF) i la tasca de després del pintat (setTimeout 0).
  await act(async () => { vi.advanceTimersByTime(40); });
};

describe('RadarModal: obrir i tancar sense bloquejar el frame', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    window.history.replaceState(null, '');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pinta primer la carcassa i munta el mapa després del primer pintat', async () => {
    render(<RadarModal lat={41.39} lon={2.17} onClose={() => {}} />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('radar-map')).toBeNull();

    await nextPaint();
    expect(screen.getByTestId('radar-map')).toBeInTheDocument();
  });

  it('amb «enrere», el modal s’amaga de seguida i onClose arriba després del pintat', async () => {
    const onClose = vi.fn();
    render(<RadarModal lat={41.39} lon={2.17} onClose={onClose} />);
    await nextPaint();

    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
    expect(screen.getByRole('dialog', { hidden: true })).toHaveClass('invisible');
    expect(onClose).not.toHaveBeenCalled();

    await nextPaint();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('la creu sense entrada d’historial pròpia també tanca en dos temps, i només un cop', async () => {
    const onClose = vi.fn();
    render(<RadarModal lat={41.39} lon={2.17} onClose={onClose} />);
    await nextPaint();
    // Sense l'entrada «radarLive» (p. ex. si una altra navegació l'ha substituïda), la creu tanca directament.
    window.history.replaceState(null, '');

    // Una sola creu (abans n'hi havia una per al mòbil i una per a l'ordinador): dos tocs seguits, un sol tancament.
    const close = screen.getByRole('button', { name: CA.closeWindow });
    fireEvent.click(close);
    fireEvent.click(close);
    expect(screen.getByRole('dialog', { hidden: true })).toHaveClass('invisible');
    expect(onClose).not.toHaveBeenCalled();

    await nextPaint();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('la pestanya Vent és el mateix mapa, en mode vent: no se’n munta cap altre ni cap iframe', async () => {
    mapMounts.count = 0;
    render(<RadarModal lat={41.39} lon={2.17} onClose={() => {}} />);
    await nextPaint();
    expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'radar');

    fireEvent.click(screen.getByRole('tab', { name: `${CA.btnWind} ${CA.windTabSub}` }));
    expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'wind');
    expect(document.querySelector('iframe')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: `${CA.btnRadar} ${CA.radarTabSub}` }));
    expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'radar');
    expect(mapMounts.count).toBe(1);
  });

  it('Radar i Vent són pestanyes: diuen quina és la triada, de quan és cada mapa, i les fletxes hi passen', async () => {
    render(<RadarModal lat={41.39} lon={2.17} onClose={() => {}} />);
    await nextPaint();
    expect(screen.getByRole('tablist', { name: CA.radarViewsLabel })).toBeInTheDocument();
    const radar = screen.getByRole('tab', { name: `${CA.btnRadar} ${CA.radarTabSub}` });
    const wind = screen.getByRole('tab', { name: `${CA.btnWind} ${CA.windTabSub}` });
    expect(radar).toHaveAttribute('aria-selected', 'true');
    expect(wind).toHaveAttribute('aria-selected', 'false');
    // El mapa és la zona de la pestanya triada, i el diàleg es diu com el mapa que es veu.
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(`${CA.btnRadar} ${CA.radarTabSub}`);
    expect(screen.getByRole('dialog')).toHaveAccessibleName(CA.radarTitle);

    fireEvent.keyDown(radar, { key: 'ArrowRight' });
    expect(wind).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(wind);
    expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'wind');
    expect(screen.getByRole('dialog')).toHaveAccessibleName(CA.windTitle);

    fireEvent.keyDown(wind, { key: 'Home' });
    expect(radar).toHaveAttribute('aria-selected', 'true');
  });

  describe('a partir de 360 px (Radar i Vent tenen botó a la barra)', () => {
    beforeEach(() => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query === '(min-width: 360px)',
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false
      })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      // @ts-expect-error jsdom no en té: es torna a l'estat de les altres proves.
      delete window.matchMedia;
    });

    it('sense pestanyes: la capçalera diu quin mapa és, i és el títol del diàleg', async () => {
      render(<RadarModal lat={41.39} lon={2.17} onClose={() => {}} />);
      await nextPaint();
      expect(screen.queryByRole('tablist')).toBeNull();
      expect(screen.queryByRole('tabpanel')).toBeNull();
      expect(screen.getByRole('heading', { name: `${CA.btnRadar} ${CA.radarTabSub}` })).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveAccessibleName(`${CA.btnRadar} ${CA.radarTabSub}`);
      expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'radar');
    });

    it('el botó Vent l\'obre directament en mode vent, amb el mateix mapa', async () => {
      mapMounts.count = 0;
      render(<RadarModal lat={41.39} lon={2.17} initialView="wind" onClose={() => {}} />);
      await nextPaint();
      expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'wind');
      expect(screen.getByRole('dialog')).toHaveAccessibleName(`${CA.btnWind} ${CA.windTabSub}`);
      expect(screen.queryByRole('tab')).toBeNull();
      expect(mapMounts.count).toBe(1);
    });
  });

  it('per sota de 360 px, obert amb el Vent, la pestanya Vent és la triada', async () => {
    render(<RadarModal lat={41.39} lon={2.17} initialView="wind" onClose={() => {}} />);
    await nextPaint();
    expect(screen.getByRole('tab', { name: `${CA.btnWind} ${CA.windTabSub}` })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('radar-map')).toHaveAttribute('data-view', 'wind');
  });

  it('obert per sobre d\'un altre modal (el detall del vent): l\'«enrere» tanca el radar i no el de sota', async () => {
    const onLowerClose = vi.fn();
    const onRadarClose = vi.fn();
    // El detall del vent fa servir useModalHistory (vegeu useViewState): el radar, el seu propi historial.
    function Lower({ radar }: { radar: boolean }) {
      useModalHistory(true, onLowerClose);
      return radar ? <RadarModal lat={41.39} lon={2.17} initialView="wind" onClose={onRadarClose} /> : null;
    }
    const { rerender } = render(<Lower radar={false} />);
    const lowerState = window.history.state;
    rerender(<Lower radar />);
    await nextPaint();
    expect(window.history.state).toEqual({ modalId: 'radarLive' });

    // «Enrere» des del radar: s'aterra a l'entrada del detall.
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: lowerState })); });
    await nextPaint();
    expect(onRadarClose).toHaveBeenCalledTimes(1);
    expect(onLowerClose).not.toHaveBeenCalled();

    // Desmuntat el radar, el següent «enrere» ja és del detall.
    rerender(<Lower radar={false} />);
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
    expect(onLowerClose).toHaveBeenCalledTimes(1);
  });

  it('si el modal es desmunta abans, el tancament pendent no crida onClose', async () => {
    const onClose = vi.fn();
    const { unmount } = render(<RadarModal lat={41.39} lon={2.17} onClose={onClose} />);
    await nextPaint();

    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });
    unmount();
    await nextPaint();
    expect(onClose).not.toHaveBeenCalled();
  });
});
