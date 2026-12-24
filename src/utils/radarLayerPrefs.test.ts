import { describe, it, expect, beforeEach } from 'vitest';
import {
  RADAR_LAYERS_KEY,
  DEFAULT_OVERLAYS,
  loadRadarLayers,
  saveRadarLayers,
  countWeatherLayers,
  countWindLayers
} from './radarLayerPrefs';

const BCN = [41.39, 2.17] as const;
const NYC = [40.71, -74.01] as const;

beforeEach(() => {
  window.localStorage.clear();
});

describe('radarLayerPrefs', () => {
  it('sense res desat, les capes per defecte', () => {
    expect(loadRadarLayers(...BCN)).toEqual({ base: 'sat_optic', overlays: DEFAULT_OVERLAYS });
  });

  it('desa i recupera el mapa de fons i les capes', () => {
    saveRadarLayers('dark', { ...DEFAULT_OVERLAYS, labels: true, nasaFires: true, night: false, lightning: false });
    const { base, overlays } = loadRadarLayers(...BCN);
    expect(base).toBe('dark');
    expect(overlays).toEqual({ ...DEFAULT_OVERLAYS, labels: true, nasaFires: true, night: false, lightning: false });
  });

  it('els núvols en color es recorden, i el satèl·lit és el del lloc consultat', () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, hdGoes: true, hdColour: true });
    expect(JSON.parse(window.localStorage.getItem(RADAR_LAYERS_KEY)!).clouds).toBe('hd');

    const bcn = loadRadarLayers(...BCN).overlays;
    expect([bcn.satIR, bcn.hdMeteosat, bcn.hdGoes, bcn.hdHimawari, bcn.hdColour]).toEqual([false, true, false, false, true]);
    const nyc = loadRadarLayers(...NYC).overlays;
    expect([nyc.satIR, nyc.hdMeteosat, nyc.hdGoes, nyc.hdHimawari]).toEqual([false, false, true, false]);
  });

  it("els «Núvols HD» en infraroig, d'una preferència desada fins a la v3.92.0, són els «Núvols»; en color, segueixen en color", () => {
    const old = (saved: object) => {
      window.localStorage.setItem(RADAR_LAYERS_KEY, JSON.stringify({ base: 'dark', ...saved }));
      const { satIR, hdMeteosat, hdColour } = loadRadarLayers(...BCN).overlays;
      return { satIR, hdMeteosat, hdColour };
    };
    const infrared = { satIR: true, hdMeteosat: false, hdColour: true };
    const colour = { satIR: false, hdMeteosat: true, hdColour: true };
    expect(old({ clouds: 'hd', hdMode: 'ir' })).toEqual(infrared);
    expect(old({ clouds: 'hd', hdMode: 'colour' })).toEqual(colour);
    expect(old({ clouds: 'global', hdMode: 'ir' })).toEqual(infrared);
    // Fins a la v3.87.0, amb `hdColour`.
    expect(old({ clouds: 'hd', hdColour: false })).toEqual(infrared);
    expect(old({ clouds: 'hd', hdColour: true })).toEqual(colour);
    expect(old({ clouds: 'hd', hdMode: 'colour', hdColour: false })).toEqual(colour);
    // El que es desa ara.
    expect(old({ clouds: 'hd' })).toEqual(colour);
  });

  it("l'Aire fred (Airmass) es recorda com a font de núvols", () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, airmass: true });
    expect(JSON.parse(window.localStorage.getItem(RADAR_LAYERS_KEY)!).clouds).toBe('airmass');
    const o = loadRadarLayers(...BCN).overlays;
    expect([o.airmass, o.satIR, o.hdMeteosat]).toEqual([true, false, false]);
  });

  it("les Masses d'aire en superfície es recorden", () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, airmass: true, airmassSurface: true });
    const o = loadRadarLayers(...BCN).overlays;
    expect([o.airmass, o.airmassSurface]).toEqual([true, true]);
  });

  it('el nivell de la temperatura (500 hPa) es recorda, i per defecte és la de 2 m', () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, airmass: true, airmassSurface: true });
    expect(loadRadarLayers(...BCN).overlays.temperatureUpper).toBe(false);
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, airmass: true, airmassSurface: true, temperatureUpper: true });
    const o = loadRadarLayers(...BCN).overlays;
    expect([o.airmass, o.airmassSurface, o.temperatureUpper]).toEqual([true, true, true]);
    // El nivell no és una capa més: no suma al botó.
    expect(countWeatherLayers(o)).toBe(countWeatherLayers({ ...o, temperatureUpper: false }));
  });

  it('el de 850 hPa també es recorda; amb una preferència desada abans que existís, és la de 2 m', () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false, airmass: true, airmassSurface: true, temperatureMid: true });
    const o = loadRadarLayers(...BCN).overlays;
    expect([o.temperatureMid, o.temperatureUpper]).toEqual([true, false]);
    expect(countWeatherLayers(o)).toBe(countWeatherLayers({ ...o, temperatureMid: false }));
    // Desat amb la v3.85.0, sense el camp: com abans.
    const saved = JSON.parse(localStorage.getItem(RADAR_LAYERS_KEY)!);
    delete saved.temperatureMid;
    localStorage.setItem(RADAR_LAYERS_KEY, JSON.stringify(saved));
    expect(loadRadarLayers(...BCN).overlays.temperatureMid).toBe(false);
  });

  it('les isobares es recorden', () => {
    saveRadarLayers('dark', { ...DEFAULT_OVERLAYS, isobars: true });
    expect(loadRadarLayers(...BCN).overlays.isobars).toBe(true);
    expect(loadRadarLayers(...BCN).overlays.isobarsUpper).toBe(false);
    saveRadarLayers('dark', { ...DEFAULT_OVERLAYS, isobars: true, isobarsUpper: true });
    expect(loadRadarLayers(...BCN).overlays.isobarsUpper).toBe(true);
    // El nivell no és una capa més: no suma al botó.
    expect(countWeatherLayers({ ...DEFAULT_OVERLAYS, isobars: true, isobarsUpper: true })).toBe(4);
    saveRadarLayers('dark', DEFAULT_OVERLAYS);
    expect(loadRadarLayers(...BCN).overlays.isobars).toBe(false);
  });

  it('sense núvols es recorda com a "Cap"', () => {
    saveRadarLayers('sat_optic', { ...DEFAULT_OVERLAYS, satIR: false });
    const o = loadRadarLayers(...BCN).overlays;
    expect([o.satIR, o.hdMeteosat, o.hdGoes, o.hdHimawari]).toEqual([false, false, false, false]);
  });

  it('el Relleu 3D no es recorda', () => {
    saveRadarLayers('relief', { ...DEFAULT_OVERLAYS, terrain3D: true });
    expect(loadRadarLayers(...BCN).overlays.terrain3D).toBe(false);
  });

  it('amb la Terra de Nit (easter egg) es manté el mapa de fons desat', () => {
    saveRadarLayers('relief', DEFAULT_OVERLAYS);
    saveRadarLayers('black_marble', { ...DEFAULT_OVERLAYS, night: false });
    const { base, overlays } = loadRadarLayers(...BCN);
    expect(base).toBe('relief');
    expect(overlays.night).toBe(false);
  });

  it('un valor malmès o estrany fa servir el per defecte (camp a camp)', () => {
    window.localStorage.setItem(RADAR_LAYERS_KEY, '{no és json');
    expect(loadRadarLayers(...BCN)).toEqual({ base: 'sat_optic', overlays: DEFAULT_OVERLAYS });

    window.localStorage.setItem(RADAR_LAYERS_KEY, JSON.stringify({ base: 'black_marble', clouds: 'meteosat', labels: 'sí', nasaReal: true }));
    expect(loadRadarLayers(...BCN)).toEqual({ base: 'sat_optic', overlays: { ...DEFAULT_OVERLAYS, nasaReal: true } });
  });

  it('compta les capes del temps, amb la imatge de fons com una sola; les de la pestanya Mapa, no', () => {
    expect(countWeatherLayers(DEFAULT_OVERLAYS)).toBe(3); // pluja, llamps i núvols
    expect(countWeatherLayers({ ...DEFAULT_OVERLAYS, satIR: false, hdMeteosat: true })).toBe(3);
    expect(countWeatherLayers({ ...DEFAULT_OVERLAYS, satIR: false })).toBe(2);
    expect(countWeatherLayers({ ...DEFAULT_OVERLAYS, labels: true, terrain3D: true, nasaFires: true, nasaReal: true })).toBe(3);
    expect(countWeatherLayers({ ...DEFAULT_OVERLAYS, isobars: true })).toBe(4);
  });

  it('al mapa de vent, les isobares, els noms i el relleu', () => {
    expect(countWindLayers(DEFAULT_OVERLAYS)).toBe(0);
    expect(countWindLayers({ ...DEFAULT_OVERLAYS, isobars: true, labels: true, terrain3D: true })).toBe(3);
  });
});
