// src/components/radar/RadarLayerMenu.test.tsx
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useEffect, useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { changeLanguage } from '../../i18n';
import { RadarLayerMenu, type Backdrop, type RadarMenuView } from './RadarLayerMenu';
import type { MapSpan } from './MapSpanToggle';
import { getCloudSource, type BaseLayerConfig, type BaseLayerType, type CloudSource, type HdAgency, type Overlays } from '../../utils/radarPhysics';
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
function Harness({ view, initial, cloudSatellite, span, onPickBackdrop }: {
  view?: RadarMenuView; initial?: Partial<Overlays>; cloudSatellite?: HdAgency | null; span?: MapSpan; onPickBackdrop?: (next: Backdrop) => void;
}) {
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
      airmassSource="msg"
      cloudSatellite={cloudSatellite}
      baseLayers={BASE_LAYERS}
      view={view}
      span={span}
      onPickBackdrop={onPickBackdrop}
    />
  );
}

const radio = (name: string) => screen.getByRole('radio', { name });
const checked = (name: string) => radio(name).getAttribute('aria-checked') === 'true';

describe('RadarLayerMenu', () => {
  beforeEach(() => { changeLanguage('ca'); });

  it('dues pestanyes, Meteo i Mapa: Meteo diu quantes capes hi ha enceses; les fletxes canvien de pestanya', () => {
    render(<Harness />);
    const weather = screen.getByRole('tab', { name: 'Meteo 3 actives' });
    // Mapa diu l'estil triat.
    const map = screen.getByRole('tab', { name: `Mapa ${BASE_LAYERS.sat_optic.name}` });
    // Per defecte: pluja, llamps i núvols.
    expect(weather.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Meteo 3 actives');
    expect(screen.getByRole('radiogroup', { name: 'Imatge de fons' })).toBeTruthy();

    fireEvent.keyDown(weather, { key: 'ArrowRight' });
    expect(map.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(map);
    expect(screen.getByRole('radiogroup', { name: 'Estil del mapa' })).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Imatge de fons' })).toBeNull();

    fireEvent.keyDown(map, { key: 'Home' });
    expect(weather.getAttribute('aria-selected')).toBe('true');
  });

  it("«Núvols» diu d'on surt la imatge que es veu: d'un satèl·lit, cada 10 minuts, o de l'IR global, cada hora", () => {
    const { rerender } = render(<Harness cloudSatellite="meteosat" />);
    expect(screen.getByText('Satèl·lit Meteosat en infraroig, una imatge cada 10 minuts')).toBeTruthy();
    rerender(<Harness cloudSatellite={null} />);
    expect(screen.getByText('Tot el món en infraroig, una imatge cada hora')).toBeTruthy();
  });

  it('les capes que se sumen són botons amb aria-pressed, el nom curt i la descripció a part', () => {
    render(<Harness />);
    const rain = screen.getByRole('button', { name: 'Pluja' });
    expect(rain.getAttribute('aria-pressed')).toBe('true');
    expect(rain).toHaveAccessibleDescription('On plou o neva ara, segons el radar');
    fireEvent.click(rain);
    expect(rain.getAttribute('aria-pressed')).toBe('false');
    expect(state.overlays.precip).toBe(false);
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();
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

  it("el nivell de la temperatura només surt amb la Temperatura triada: en superfície, a 850 hPa o a 500 hPa", () => {
    render(<Harness />);
    expect(screen.queryByRole('radiogroup', { name: 'Nivell de la temperatura' })).toBeNull();
    fireEvent.click(radio('Temperatura'));
    const level = () => screen.getByRole('radiogroup', { name: 'Nivell de la temperatura' });
    const levelChecked = (name: string) => within(level()).getByRole('radio', { name }).getAttribute('aria-checked') === 'true';
    expect(within(level()).getAllByRole('radio').map((r) => r.textContent)).toEqual(['En superfície a 2 m', '850 hPa uns 1.500 m', '500 hPa uns 5.500 m']);
    expect(levelChecked('En superfície a 2 m')).toBe(true);

    fireEvent.click(within(level()).getByRole('radio', { name: '500 hPa uns 5.500 m' }));
    expect(state.overlays.temperatureUpper).toBe(true);
    expect(state.overlays.temperatureMid).toBe(false);
    expect(state.overlays.airmassSurface).toBe(true);
    expect(screen.getByText(/Temperatura a 500 hPa \(uns 5\.500 m\)/)).toBeTruthy();

    // De 500 a 850 hPa: només un dels dos.
    fireEvent.click(within(level()).getByRole('radio', { name: '850 hPa uns 1.500 m' }));
    expect(state.overlays.temperatureUpper).toBe(false);
    expect(state.overlays.temperatureMid).toBe(true);
    expect(levelChecked('850 hPa uns 1.500 m')).toBe(true);
    expect(screen.getByText(/Temperatura a 850 hPa \(uns 1\.500 m\).*0 i -5 °C \(neu\)/)).toBeTruthy();

    // Amb una altra imatge de fons, el selector se'n va (el nivell es queda desat per quan hi tornis).
    fireEvent.click(radio("Masses d'aire"));
    expect(screen.queryByRole('radiogroup', { name: 'Nivell de la temperatura' })).toBeNull();
    fireEvent.click(radio('Temperatura'));
    expect(levelChecked('850 hPa uns 1.500 m')).toBe(true);

    // Amb les fletxes, com els altres selectors; i de tornada a la superfície, cap dels dos.
    fireEvent.keyDown(within(level()).getByRole('radio', { name: '850 hPa uns 1.500 m' }), { key: 'ArrowLeft' });
    expect(levelChecked('En superfície a 2 m')).toBe(true);
    expect(state.overlays.temperatureUpper).toBe(false);
    expect(state.overlays.temperatureMid).toBe(false);
  });

  it("el nivell de les isobares només surt amb les isobares enceses", () => {
    render(<Harness />);
    expect(screen.queryByRole('radiogroup', { name: 'Nivell de pressió' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Isobares' }));
    fireEvent.click(radio('Isohipses · 500 hPa'));
    expect(state.overlays.isobarsUpper).toBe(true);
    expect(checked('En superfície')).toBe(false);
  });

  it("al mapa de vent, el menú només té el que s'hi veu: isobares, noms i relleu 3D", () => {
    render(<Harness view="wind" />);
    // Sense pestanyes: un sol grup, amb el seu títol.
    const menu = screen.getByRole('dialog', { name: 'Capes del vent' });
    expect(within(menu).queryByRole('tab')).toBeNull();
    for (const name of ['Isobares', 'Noms', 'Relleu 3D']) expect(within(menu).getByRole('button', { name })).toBeTruthy();
    for (const name of ['Pluja', 'Llamps', 'Nit', 'Foto NASA', 'Focs']) expect(within(menu).queryByRole('button', { name })).toBeNull();
    expect(within(menu).queryByRole('radiogroup', { name: 'Imatge de fons' })).toBeNull();
    expect(within(menu).queryByRole('radiogroup', { name: 'Estil del mapa' })).toBeNull();

    // Els comptes, només del que s'hi veu: la pluja, els núvols i la nit hi són encesos però no s'hi compten.
    expect(within(menu).getByText('Cap activa')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Capes del mapa · 0 capes actives$/ })).toBeTruthy();
    expect(screen.queryByTestId('layers-active-count')).toBeNull();

    // Les isobares s'encenen aquí, amb el nivell a sota; el botó diu «Capes» i el número va del color del vent.
    fireEvent.click(within(menu).getByRole('button', { name: 'Isobares' }));
    expect(state.overlays.isobars).toBe(true);
    expect(radio('En superfície')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Capes del mapa · 1 capa activa$/ })).toHaveTextContent(/^Capes1$/);
    expect(screen.getByTestId('layers-active-count')).toHaveClass('bg-emerald-400');
    // El que era del radar no s'ha tocat.
    expect(state.overlays.precip).toBe(true);
  });

  it('estil del mapa: un radiogroup amb els quatre mapes; la Terra de Nit no hi surt', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: /^Mapa/ }));
    const group = screen.getByRole('radiogroup', { name: 'Estil del mapa' });
    expect(within(group).getAllByRole('radio').map((el) => el.textContent)).toEqual(['Fosc', 'Clar', 'Relleu', 'Satèl·lit']);
    fireEvent.click(radio('Relleu'));
    expect(state.base).toBe('relief');
    expect(checked('Relleu')).toBe(true);
  });

  it('amb la temperatura a 6 dies, les capes que són només del radar surten apagades i no es toquen', () => {
    render(<Harness span="forecast" initial={{ satIR: false, airmass: true, airmassSurface: true, precip: true, lightning: true, isobars: true }} />);
    for (const name of ['Pluja', 'Llamps']) {
      const tile = screen.getByRole('button', { name });
      expect(tile).toBeDisabled();
      expect(tile).toHaveAttribute('aria-pressed', 'false');
      // La pluja sí que té previsió, però no alhora que la temperatura.
      expect(tile).toHaveTextContent(name === 'Pluja' ? 'Sense la temperatura' : 'Només al radar');
      fireEvent.click(tile);
    }
    // El que tenia triat l'usuari es queda igual: en tornar al radar, la pluja hi és.
    expect(state.overlays).toMatchObject({ precip: true, lightning: true });
    // Les isobares i la temperatura, sí; són les dues que es compten.
    expect(screen.getByRole('button', { name: 'Isobares' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();
  });

  it('amb la pluja a 6 dies, la Pluja és la prevista i no hi ha cap imatge de fons; triar la que ja hi havia ho avisa igualment', () => {
    const onPickBackdrop = vi.fn();
    render(<Harness span="rain" onPickBackdrop={onPickBackdrop} initial={{ satIR: false, hdMeteosat: true, precip: true, lightning: true, isobars: true }} />);
    const rain = screen.getByRole('button', { name: 'Pluja' });
    expect(rain).toBeEnabled();
    expect(rain).toHaveAttribute('aria-pressed', 'true');
    expect(rain).toHaveTextContent('Previsió');
    expect(screen.getByRole('button', { name: 'Llamps' })).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();
    expect(checked('Cap')).toBe(true);
    expect(checked('Núvols HD')).toBe(false);
    expect(screen.queryByRole('radiogroup', { name: 'Satèl·lit HD' })).toBeNull();
    // «Cap» ja surt triat: tocar-lo no esborra el satèl·lit de l'usuari.
    fireEvent.click(radio('Cap'));
    expect(onPickBackdrop).not.toHaveBeenCalled();
    expect(state.overlays.hdMeteosat).toBe(true);
    fireEvent.click(radio('Núvols HD'));
    expect(onPickBackdrop).toHaveBeenCalledWith('hd');
    expect(state.overlays.hdMeteosat).toBe(true);
  });

  it('amb les últimes 24 h del satèl·lit, la pluja i els llamps són «només a 2 h»; la nit i les isobares, no', () => {
    render(<Harness span="history" initial={{ satIR: false, hdMeteosat: true, precip: true, lightning: true, isobars: true, night: true }} />);
    for (const name of ['Pluja', 'Llamps']) {
      const tile = screen.getByRole('button', { name });
      expect(tile).toBeDisabled();
      expect(tile).toHaveTextContent('Només a «2 h»');
    }
    expect(screen.getByRole('button', { name: 'Isobares' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /^Mapa/ }));
    expect(screen.getByRole('button', { name: 'Nit' })).toBeEnabled();
  });
});
