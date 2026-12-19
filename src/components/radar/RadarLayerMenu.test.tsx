// src/components/radar/RadarLayerMenu.test.tsx
import { describe, it, expect, beforeEach } from 'vitest';
import { useEffect, useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { changeLanguage } from '../../i18n';
import { RadarLayerMenu, type RadarMenuView } from './RadarLayerMenu';
import { getCloudSource, type BaseLayerConfig, type BaseLayerType, type CloudSource, type Overlays } from '../../utils/radarPhysics';
import { DEFAULT_OVERLAYS } from '../../utils/radarLayerPrefs';

const BASE_LAYERS: Record<BaseLayerType, BaseLayerConfig> = {
  dark: { name: 'Fosc', url: '', attribution: '' },
  light: { name: 'Clar', url: '', attribution: '' },
  relief: { name: 'Relleu', url: '', attribution: '' },
  sat_optic: { name: 'Satèl·lit', url: '', attribution: '' },
  black_marble: { name: 'Terra de Nit (NASA)', url: '', attribution: '' }
};

// Estat com el de RadarMap: toggleOverlay inverteix una capa i setCloudSource escriu la imatge de fons.
const state = {} as { overlays: Overlays; base: BaseLayerType };
function Harness({ view, initial }: { view?: RadarMenuView; initial?: Partial<Overlays> }) {
  const [overlays, setOverlays] = useState<Overlays>({ ...DEFAULT_OVERLAYS, ...initial });
  const [base, setBase] = useState<BaseLayerType>('sat_optic');
  const [open, setOpen] = useState(true);
  useEffect(() => { Object.assign(state, { overlays, base }); });
  const setCloudSource = (source: CloudSource) => setOverlays((prev) => ({
    ...prev,
    satIR: source === 'global',
    hdMeteosat: source === 'meteosat',
    hdGoes: source === 'goes',
    hdHimawari: source === 'himawari',
    airmass: source === 'airmass'
  }));
  return (
    <RadarLayerMenu
      showLayerMenu={open}
      setShowLayerMenu={setOpen}
      activeBaseLayer={base}
      setActiveBaseLayer={setBase}
      overlays={overlays}
      toggleOverlay={(key) => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
      cloudSource={getCloudSource(overlays)}
      setCloudSource={setCloudSource}
      homeHdAgency="meteosat"
      homeAirmassSource="msg"
      baseLayers={BASE_LAYERS}
      view={view}
    />
  );
}

const radio = (name: string) => screen.getByRole('radio', { name });
const checked = (name: string) => radio(name).getAttribute('aria-checked') === 'true';

describe('RadarLayerMenu', () => {
  beforeEach(() => { changeLanguage('ca'); });

  it('dues pestanyes, Temps i Mapa, amb les capes enceses de cadascuna; les fletxes canvien de pestanya', () => {
    render(<Harness />);
    const weather = screen.getByRole('tab', { name: 'Temps' });
    const map = screen.getByRole('tab', { name: 'Mapa' });
    // Per defecte: pluja, llamps i núvols (Temps) i nit (Mapa).
    expect(weather).toHaveTextContent('Temps3');
    expect(map).toHaveTextContent('Mapa1');
    expect(weather.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Temps');
    expect(screen.getByRole('radiogroup', { name: 'Imatge de fons' })).toBeTruthy();

    fireEvent.keyDown(weather, { key: 'ArrowRight' });
    expect(map.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(map);
    expect(screen.getByRole('radiogroup', { name: 'Estil del mapa' })).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Imatge de fons' })).toBeNull();

    fireEvent.keyDown(map, { key: 'Home' });
    expect(weather.getAttribute('aria-selected')).toBe('true');
  });

  it('les capes que se sumen són botons amb aria-pressed, el nom curt i la descripció a part', () => {
    render(<Harness />);
    const rain = screen.getByRole('button', { name: 'Pluja' });
    expect(rain.getAttribute('aria-pressed')).toBe('true');
    expect(rain).toHaveAccessibleDescription('On plou o neva ara, segons el radar');
    fireEvent.click(rain);
    expect(rain.getAttribute('aria-pressed')).toBe('false');
    expect(state.overlays.precip).toBe(false);
    expect(screen.getByRole('tab', { name: 'Temps' })).toHaveTextContent('Temps2');
  });

  it("imatge de fons: «Temperatura» són les masses d'aire en superfície, i «Masses d'aire» les torna a alçada", () => {
    render(<Harness />);
    expect(checked('Núvols')).toBe(true);

    fireEvent.click(radio('Temperatura'));
    expect(getCloudSource(state.overlays)).toBe('airmass');
    expect(state.overlays.airmassSurface).toBe(true);
    expect([checked('Temperatura'), checked("Masses d'aire")]).toEqual([true, false]);
    expect(screen.getByText('Temperatura a 2 m segons el model, hora a hora')).toBeTruthy();

    fireEvent.click(radio("Masses d'aire"));
    expect(getCloudSource(state.overlays)).toBe('airmass');
    expect(state.overlays.airmassSurface).toBe(false);
    expect([checked('Temperatura'), checked("Masses d'aire")]).toEqual([false, true]);

    fireEvent.click(radio('Cap'));
    expect(getCloudSource(state.overlays)).toBe('none');
  });

  it("dins d'un grup d'opcions, només la triada és al Tab i les fletxes trien la següent", () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Imatge de fons' });
    const tabbable = within(group).getAllByRole('radio').filter((el) => el.tabIndex === 0);
    expect(tabbable.map((el) => el.textContent)).toEqual(['Núvols']);

    fireEvent.keyDown(radio('Núvols'), { key: 'ArrowRight' });
    expect(checked('Núvols HD')).toBe(true);
    expect(document.activeElement).toBe(radio('Núvols HD'));
    expect(getCloudSource(state.overlays)).toBe('meteosat');
    // Les opcions del satèl·lit HD surten al requadre de sota.
    expect(screen.getByRole('radiogroup', { name: 'Satèl·lit HD' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Mode del satèl·lit HD' })).toBeTruthy();

    fireEvent.keyDown(radio('Núvols HD'), { key: 'ArrowLeft' });
    expect(checked('Núvols')).toBe(true);
    expect(screen.queryByRole('radiogroup', { name: 'Satèl·lit HD' })).toBeNull();
  });

  it("el nivell de les isobares només surt amb les isobares enceses", () => {
    render(<Harness />);
    expect(screen.queryByRole('radiogroup', { name: 'Nivell de les isobares' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Isobares' }));
    fireEvent.click(radio('En alçada · 500 hPa'));
    expect(state.overlays.isobarsUpper).toBe(true);
    expect(checked('En superfície')).toBe(false);
  });

  it('al mapa de vent, pluja, llamps, imatge de fons i foto NASA es veuen «només al radar», però es poden canviar', () => {
    render(<Harness view="wind" />);
    expect(screen.getByRole('button', { name: 'Pluja' })).toHaveAccessibleDescription(/^Només al radar\./);
    expect(screen.getByRole('button', { name: 'Llamps' })).toHaveAccessibleDescription(/^Només al radar\./);
    expect(screen.getByRole('button', { name: 'Isobares' })).not.toHaveAccessibleDescription(/Només al radar/);
    expect(screen.getByRole('radiogroup', { name: 'Imatge de fons' })).toHaveAccessibleDescription(/^Només al radar · /);

    fireEvent.click(screen.getByRole('button', { name: 'Pluja' }));
    expect(state.overlays.precip).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: 'Mapa' }));
    expect(screen.getByRole('button', { name: 'Foto NASA' })).toHaveAccessibleDescription(/^Només al radar\./);
    expect(screen.getByRole('button', { name: 'Nit' })).not.toHaveAccessibleDescription(/Només al radar/);
  });

  it('estil del mapa: un radiogroup amb els quatre mapes; la Terra de Nit no hi surt', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: 'Mapa' }));
    const group = screen.getByRole('radiogroup', { name: 'Estil del mapa' });
    expect(within(group).getAllByRole('radio').map((el) => el.textContent)).toEqual(['Fosc', 'Clar', 'Relleu', 'Satèl·lit']);
    fireEvent.click(radio('Relleu'));
    expect(state.base).toBe('relief');
    expect(checked('Relleu')).toBe(true);
  });
});
