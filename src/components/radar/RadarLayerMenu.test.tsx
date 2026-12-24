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
  sat_optic: { name: 'Terra', url: '', attribution: '' },
  black_marble: { name: 'Terra de Nit (NASA)', url: '', attribution: '' }
};

// Estat com el de RadarMap: toggleOverlay inverteix una capa i setCloudSource escriu la imatge de fons.
const state = {} as { overlays: Overlays; base: BaseLayerType };
function Harness({ view, initial, cloudSatellite, hdAgency = 'meteosat', hdCovered = true, span, onPickBackdrop }: {
  view?: RadarMenuView; initial?: Partial<Overlays>; cloudSatellite?: HdAgency | null; hdAgency?: HdAgency; hdCovered?: boolean; span?: MapSpan; onPickBackdrop?: (next: Backdrop) => void;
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
      hdAgency={hdAgency}
      hdCovered={hdCovered}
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
const IR = 'Infraroig es veu el mapa';
const COLOUR = 'Color com una foto';
const T850 = 'Temperatura 850 hPa 1.500 m';
const T500 = 'Temperatura 500 hPa 5.500 m';
const fold = () => screen.getByRole('button', { name: /^En altura/ });
const isOpen = () => fold().getAttribute('aria-expanded') === 'true';
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';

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
    // El número del botó és el de Meteo: la nit, que també és encesa, no hi suma.
    expect(state.overlays.night).toBe(true);
    expect(screen.getByTestId('layers-active-count')).toHaveTextContent('3');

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

  it('obert, només hi ha el de cada dia: «En altura» és plegada', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Imatge de fons' });
    expect(within(group).getAllByRole('radio').map((el) => el.textContent)).toEqual(['Cap', 'Núvols', 'Temperatura']);
    expect(checked('Núvols')).toBe(true);
    expect(isOpen()).toBe(false);
    expect(fold()).toHaveAccessibleName("En altura Masses d'aire, 850 i 500 hPa");
    expect(screen.queryByRole('radio', { name: "Masses d'aire" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Isohipses' })).toBeNull();
  });

  it("«Temperatura» és la de 2 m; les de 850 i 500 hPa i les masses d'aire són a «En altura», de la mateixa tria", () => {
    render(<Harness />);
    fireEvent.click(radio('Temperatura'));
    expect(state.overlays).toMatchObject({ airmass: true, airmassSurface: true, temperatureMid: false, temperatureUpper: false });
    expect(screen.getByText('Temperatura a 2 m segons el model, hora a hora')).toBeTruthy();
    expect(isOpen()).toBe(false);

    fireEvent.click(fold());
    fireEvent.click(radio(T500));
    expect(state.overlays).toMatchObject({ airmass: true, airmassSurface: true, temperatureMid: false, temperatureUpper: true });
    expect([checked(T500), checked('Temperatura'), checked('Núvols')]).toEqual([true, false, false]);
    // La descripció va amb la imatge triada, i la fila en diu el nom.
    expect(screen.getByRole('radiogroup', { name: 'En altura' })).toHaveAccessibleDescription(/^Temperatura a 500 hPa \(uns 5\.500 m\)/);
    expect(screen.getByRole('radiogroup', { name: 'Imatge de fons' })).not.toHaveAccessibleDescription();
    expect(fold()).toHaveAccessibleName('En altura 500 hPa');

    // De 500 a 850 hPa: només un dels dos.
    fireEvent.click(radio(T850));
    expect(state.overlays).toMatchObject({ temperatureMid: true, temperatureUpper: false });
    expect(screen.getByText(/Temperatura a 850 hPa \(uns 1\.500 m\).*0 i -5 °C \(neu\)/)).toBeTruthy();

    fireEvent.click(radio("Masses d'aire"));
    expect(state.overlays).toMatchObject({ airmass: true, airmassSurface: false });
    expect([checked("Masses d'aire"), checked(T850)]).toEqual([true, false]);

    // I la Temperatura torna a ser la de 2 m, encara que l'última fos la de 850.
    fireEvent.click(radio('Temperatura'));
    expect(state.overlays).toMatchObject({ airmassSurface: true, temperatureMid: false, temperatureUpper: false });
    expect(fold()).toHaveAccessibleName("En altura Masses d'aire, 850 i 500 hPa");

    fireEvent.click(radio('Cap'));
    expect(getCloudSource(state.overlays)).toBe('none');
  });

  it("dins d'un grup d'opcions, només la triada és al Tab i les fletxes trien la següent", () => {
    render(<Harness />);
    const tabbable = (name: string) => within(screen.getByRole('radiogroup', { name })).getAllByRole('radio').filter((el) => el.tabIndex === 0).map((el) => el.textContent);
    expect(tabbable('Imatge de fons')).toEqual(['Núvols']);
    // Al grup que no té la triada s'hi entra per la primera.
    fireEvent.click(fold());
    expect(tabbable('En altura')).toEqual(["Masses d'aire"]);

    fireEvent.keyDown(radio('Núvols'), { key: 'ArrowRight' });
    expect(checked('Temperatura')).toBe(true);
    expect(document.activeElement).toBe(radio('Temperatura'));
    fireEvent.keyDown(radio('Temperatura'), { key: 'ArrowLeft' });
    expect(checked('Núvols')).toBe(true);

    fireEvent.keyDown(radio("Masses d'aire"), { key: 'ArrowRight' });
    expect(checked(T850)).toBe(true);
    expect(document.activeElement).toBe(radio(T850));
    expect(tabbable('Imatge de fons')).toEqual(['Cap']);
  });

  it("els «Núvols», en infraroig o en color: el satèl·lit el posa l'app, el d'on mira el mapa", () => {
    const { rerender } = render(<Harness cloudSatellite="meteosat" />);
    expect(screen.getByRole('radiogroup', { name: 'Com es veuen els núvols' })).toBeTruthy();
    expect([checked(IR), checked(COLOUR)]).toEqual([true, false]);

    fireEvent.click(radio(COLOUR));
    expect(getCloudSource(state.overlays)).toBe('meteosat');
    expect([checked('Núvols'), checked(IR), checked(COLOUR)]).toEqual([true, false, true]);
    expect(screen.getByText('Satèl·lit Meteosat, cada 10 minuts. De nit, en infraroig')).toBeTruthy();
    for (const name of [/Meteosat/, /GOES/, /Himawari/]) expect(screen.queryByRole('radio', { name })).toBeNull();

    // En moure el mapa.
    rerender(<Harness hdAgency="goes" />);
    expect(screen.getByText(/^Satèl·lit GOES, cada 10 minuts/)).toBeTruthy();
    rerender(<Harness hdAgency="himawari" />);
    expect(screen.getByText('El satèl·lit Himawari no té color: es veu en infraroig, una imatge cada 10 minuts')).toBeTruthy();
    rerender(<Harness hdAgency="himawari" hdCovered={false} />);
    expect(screen.getByText("Aquí no hi arriba cap satèl·lit en color: es veu l'infraroig, una imatge cada hora")).toBeTruthy();

    // En treure'ls i tornar-los a posar, com els tenies.
    rerender(<Harness hdAgency="goes" />);
    fireEvent.click(radio('Cap'));
    expect(screen.queryByRole('radiogroup', { name: 'Com es veuen els núvols' })).toBeNull();
    fireEvent.click(radio('Núvols'));
    expect(getCloudSource(state.overlays)).toBe('goes');
    fireEvent.click(radio(IR));
    expect(getCloudSource(state.overlays)).toBe('global');
  });

  it('Isobares i Isohipses són dues capes al menú, i en encendre-n una es treu l\'altra', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Isobares' }));
    expect(state.overlays).toMatchObject({ isobars: true, isobarsUpper: false });
    expect(pressed('Isobares')).toBe(true);
    expect(screen.queryByRole('radiogroup', { name: 'Nivell de pressió' })).toBeNull();

    fireEvent.click(fold());
    fireEvent.click(screen.getByRole('button', { name: 'Isohipses' }));
    expect(state.overlays).toMatchObject({ isobars: true, isobarsUpper: true });
    expect([pressed('Isobares'), pressed('Isohipses')]).toEqual([false, true]);
    expect(fold()).toHaveAccessibleName('En altura Isohipses');

    fireEvent.click(screen.getByRole('button', { name: 'Isobares' }));
    expect(state.overlays).toMatchObject({ isobars: true, isobarsUpper: false });
    fireEvent.click(screen.getByRole('button', { name: 'Isobares' }));
    expect(state.overlays.isobars).toBe(false);

    // Apagades, les Isohipses s'encenen d'un sol toc, i un altre les apaga.
    fireEvent.click(screen.getByRole('button', { name: 'Isohipses' }));
    expect(state.overlays).toMatchObject({ isobars: true, isobarsUpper: true });
    fireEvent.click(screen.getByRole('button', { name: 'Isohipses' }));
    expect(state.overlays.isobars).toBe(false);
  });

  it("«En altura» s'obre sola si en tens res encès; plegada, en diu el nom", () => {
    render(<Harness initial={{ satIR: false, airmass: true, airmassSurface: true, temperatureMid: true, isobars: true, isobarsUpper: true }} />);
    expect(isOpen()).toBe(true);
    expect(checked(T850)).toBe(true);
    fireEvent.click(fold());
    expect(isOpen()).toBe(false);
    expect(fold()).toHaveAccessibleName('En altura 850 hPa · Isohipses');
    // En tancar i tornar a obrir el menú, torna a sortir oberta.
    fireEvent.click(screen.getByRole('button', { name: 'Tancar menú de capes' }));
    fireEvent.click(screen.getByRole('button', { name: /^Capes del mapa/ }));
    expect(isOpen()).toBe(true);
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
    expect(within(group).getAllByRole('radio').map((el) => el.textContent)).toEqual(['Fosc', 'Clar', 'Relleu', 'Terra']);
    fireEvent.click(radio('Relleu'));
    expect(state.base).toBe('relief');
    expect(checked('Relleu')).toBe(true);
  });

  it('amb la temperatura a 6 dies, els llamps, que són d\'ara, no es toquen; la Pluja sí, i ocupa el lloc de la temperatura', () => {
    render(<Harness span="forecast" initial={{ satIR: false, airmass: true, airmassSurface: true, precip: true, lightning: true, isobars: true }} />);
    const lightning = screen.getByRole('button', { name: 'Llamps' });
    expect(lightning).toBeDisabled();
    expect(lightning).toHaveAttribute('aria-pressed', 'false');
    expect(lightning).toHaveTextContent('Només a «Ara»');
    fireEvent.click(lightning);
    // El que tenia triat l'usuari es queda igual: en tornar a «Ara», hi són.
    expect(state.overlays).toMatchObject({ precip: true, lightning: true });
    // Les isobares i la temperatura, sí; són les dues que es compten.
    expect(screen.getByRole('button', { name: 'Isobares' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();

    const rain = screen.getByRole('button', { name: 'Pluja' });
    expect(rain).toHaveAttribute('aria-pressed', 'false');
    expect(rain).toHaveTextContent('Previsió');
    expect(rain).toHaveAccessibleDescription('La pluja prevista, en lloc de la temperatura');
    fireEvent.click(rain);
    expect(state.overlays.precip).toBe(true);
    expect(getCloudSource(state.overlays)).toBe('none');
  });

  it('amb la temperatura a 6 dies, la Pluja apagada també s\'encén', () => {
    render(<Harness span="forecast" initial={{ satIR: false, airmass: true, airmassSurface: true, precip: false }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pluja' }));
    expect(state.overlays.precip).toBe(true);
    expect(getCloudSource(state.overlays)).toBe('none');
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
    expect(checked('Núvols')).toBe(false);
    expect(screen.queryByRole('radiogroup', { name: 'Com es veuen els núvols' })).toBeNull();
    // «Cap» ja surt triat: tocar-lo no esborra el satèl·lit de l'usuari.
    fireEvent.click(radio('Cap'));
    expect(onPickBackdrop).not.toHaveBeenCalled();
    expect(state.overlays.hdMeteosat).toBe(true);
    fireEvent.click(radio('Núvols'));
    expect(onPickBackdrop).toHaveBeenCalledWith('clouds');
    expect(state.overlays.hdMeteosat).toBe(true);
  });

  it('amb les últimes 24 h del satèl·lit, la pluja i els llamps són «només a Ara»; la nit i les isobares, no', () => {
    render(<Harness span="history" initial={{ satIR: false, hdMeteosat: true, precip: true, lightning: true, isobars: true, night: true }} />);
    for (const name of ['Pluja', 'Llamps']) {
      const tile = screen.getByRole('button', { name });
      expect(tile).toBeDisabled();
      expect(tile).toHaveTextContent('Només a «Ara»');
    }
    expect(screen.getByRole('button', { name: 'Isobares' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Meteo 2 actives' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /^Mapa/ }));
    expect(screen.getByRole('button', { name: 'Nit' })).toBeEnabled();
  });
});
