import { describe, it, expect } from 'vitest';
// @ts-expect-error — mòdul intern de mapbox-gl sense declaració de tipus per a aquesta ruta
import { featureFilter } from 'mapbox-gl/dist/style-spec/index.es.js';
import { airmassRestSlot, seesAirmassRest, computeAirmassSlot, airmassSourceForPoint, AirmassLatestSchema, HD_VARIANTS, computeMeteosatSlot, computeGibsSlot, computeLightningSlots, computeAmericasLightningSlots, GibsTimelineSchema, HdTimelineSchema, HD_BOUNDS, LightningLatestSchema, getNasaFiresWmsUrl, hdAgencyForPoint, getCloudSource, radarOpeningZoom, tempLevelOf, pressureTempMaxZoom, hasUpperTemperature, withCloudSatellite, withHdAgency, hdCoversPoint, globalCloudTilePath, isMeteosatOnlyView, COUNTRY_OUTLINE_FILTER } from './radarPhysics';
import { DEFAULT_OVERLAYS } from './radarLayerPrefs';

// Franges de la capa HD: Meteosat amb hores pròpies (MTG cada 10 min, MSG de
// reserva cada 15) i GOES/Himawari amb les franges de GIBS (cada 10 min).
const T = Date.UTC(2026, 9, 19, 16, 0, 0) / 1000; // múltiple de 10 i de 15 min

describe('computeMeteosatSlot', () => {
  const mtg = { layer: 'mtg' as const, latest: T, cadence: 600, source: 'caps' as const };

  it('MTG: la desena de minuts del fotograma', () => {
    expect(computeMeteosatSlot(T - 3600 + 7 * 60, mtg, 0)).toEqual({ variant: 'mtg', slot: T - 3600 });
    expect(computeMeteosatSlot(T - 600, mtg, 0)).toEqual({ variant: 'mtg', slot: T - 600 });
  });

  it('un fotograma posterior a l\'última imatge publicada fa servir aquesta', () => {
    expect(computeMeteosatSlot(T + 25 * 60, mtg, 0).slot).toBe(T);
  });

  it('MSG: quinzenes de minuts', () => {
    const msg = { layer: 'msg' as const, latest: T, cadence: 900, source: 'caps' as const };
    expect(computeMeteosatSlot(T - 3600 + 14 * 60, msg, 0)).toEqual({ variant: 'msg', slot: T - 3600 });
  });

  it('sense /latest: MTG amb l\'hora calculada (ara − 30 min)', () => {
    const now = T + 30 * 60 + 9 * 60; // 16:39 → 16:09 → 16:00
    expect(computeMeteosatSlot(now - 60, null, now)).toEqual({ variant: 'mtg', slot: T });
    expect(computeMeteosatSlot(T - 3600, null, now)).toEqual({ variant: 'mtg', slot: T - 3600 });
  });
});

describe('computeMeteosatSlot en color (GeoColour)', () => {
  const colour = { latest: T - 600, cadence: 600, source: 'caps' as const };
  const mtg = { layer: 'mtg' as const, latest: T, cadence: 600, source: 'caps' as const, colour };

  it('amb franja de GeoColour: variant mtgColour amb la seva pròpia última imatge', () => {
    expect(computeMeteosatSlot(T - 3600 + 7 * 60, mtg, 0, true)).toEqual({ variant: 'mtgColour', slot: T - 3600 });
    expect(computeMeteosatSlot(T + 25 * 60, mtg, 0, true)).toEqual({ variant: 'mtgColour', slot: T - 600 });
  });

  it('GeoColour no disponible, worker antic o MSG: l\'IR', () => {
    expect(computeMeteosatSlot(T, { ...mtg, colour: null }, 0, true)).toEqual({ variant: 'mtg', slot: T });
    expect(computeMeteosatSlot(T, { layer: 'mtg', latest: T, cadence: 600, source: 'caps' }, 0, true)).toEqual({ variant: 'mtg', slot: T });
    expect(computeMeteosatSlot(T, { layer: 'msg', latest: T, cadence: 900, source: 'caps', colour }, 0, true)).toEqual({ variant: 'msg', slot: T });
  });

  it('sense /latest: GeoColour amb l\'hora calculada', () => {
    const now = T + 30 * 60 + 9 * 60;
    expect(computeMeteosatSlot(now - 60, null, now, true)).toEqual({ variant: 'mtgColour', slot: T });
  });
});

describe('computeLightningSlots', () => {
  const latest = { latest: T, cadence: 300, source: 'caps' as const };

  it('les dues franges de 5 min al voltant del fotograma: [T − 5, T + 5)', () => {
    expect(computeLightningSlots(T - 3600, latest, 0)).toEqual([T - 3900, T - 3600]);
    // Fotograma no alineat a 5 min (p. ex. RainViewer): les del seu interval.
    expect(computeLightningSlots(T - 3600 + 120, latest, 0)).toEqual([T - 3900, T - 3600]);
  });

  it('mai més noves que l\'última publicada', () => {
    expect(computeLightningSlots(T + 300, latest, 0)).toEqual([T]);
    expect(computeLightningSlots(T + 1800, latest, 0)).toEqual([T]);
  });

  it('null (Lightning Imager aturat): cap franja; sense /latest: hora calculada', () => {
    expect(computeLightningSlots(T, null, 0)).toEqual([]);
    const now = T + 30 * 60 + 2 * 60;
    expect(computeLightningSlots(T + 600, undefined, now)).toEqual([T]);
  });
});

describe('computeAmericasLightningSlots', () => {
  // nowCOAST: finestres de 15 min etiquetades amb el final.
  const latest = { latest: T, cadence: 900, source: 'caps' as const };

  it('la finestra que conté el fotograma, (F − 15 min, F]: amb fotogrames de 10 min, cada una surt un o dos cops', () => {
    expect(computeAmericasLightningSlots(T - 3600, latest, 0)).toEqual([T - 3600]); // alineat: la que hi acaba
    expect(computeAmericasLightningSlots(T - 3000, latest, 0)).toEqual([T - 2700]);
    expect(computeAmericasLightningSlots(T - 2400, latest, 0)).toEqual([T - 1800]);
    expect(computeAmericasLightningSlots(T - 1800, latest, 0)).toEqual([T - 1800]);
  });

  it('mai més nova que l\'última publicada', () => {
    expect(computeAmericasLightningSlots(T + 600, latest, 0)).toEqual([T]);
    expect(computeAmericasLightningSlots(T + 3600, latest, 0)).toEqual([T]);
  });

  it('null (nowCOAST aturat): cap finestra; sense /latest: hora calculada (ara − 30 min)', () => {
    expect(computeAmericasLightningSlots(T, null, 0)).toEqual([]);
    expect(computeAmericasLightningSlots(T + 1800, undefined, T + 1800 + 30 * 60 + 60)).toEqual([T + 1800]);
    expect(computeAmericasLightningSlots(T + 3600, undefined, T + 1800 + 30 * 60 + 60)).toEqual([T + 1800]);
  });
});

describe('computeGibsSlot', () => {
  // GIBS té de T − 60 a T cada 10 min, menys T − 20 (forat).
  const slots = [T - 3600, T - 3000, T - 2400, T - 1800, T - 600, T];
  const product = (latest: number) => ({ latest, cadence: 600, source: 'caps' as const, slots: slots.filter((s) => s <= latest) });
  const timeline = { ir: product(T), colour: product(T - 600) };

  it('la franja més nova fins a l\'hora del fotograma; on falta, l\'anterior', () => {
    expect(computeGibsSlot(T - 1800 + 5 * 60, timeline, 0)).toEqual({ variant: 'gibs', slot: T - 1800 });
    expect(computeGibsSlot(T - 1200, timeline, 0)).toEqual({ variant: 'gibs', slot: T - 1800 });
    expect(computeGibsSlot(T - 600, timeline, 0)).toEqual({ variant: 'gibs', slot: T - 600 });
  });

  it('fotograma posterior a l\'última: l\'última; anterior a totes: la primera', () => {
    expect(computeGibsSlot(T + 25 * 60, timeline, 0).slot).toBe(T);
    expect(computeGibsSlot(T - 5 * 3600, timeline, 0).slot).toBe(T - 3600);
  });

  it('en color, les franges de GeoColor; sense GeoColor (Himawari), l\'IR', () => {
    expect(computeGibsSlot(T, timeline, 0, true)).toEqual({ variant: 'gibsColour', slot: T - 600 });
    expect(computeGibsSlot(T, { ...timeline, colour: null }, 0, true)).toEqual({ variant: 'gibs', slot: T });
  });

  it('sense /latest: la desena del fotograma, com a molt ara − 40 min, en IR', () => {
    const now = T + 3600;
    expect(computeGibsSlot(T - 600 + 7 * 60, null, now, true)).toEqual({ variant: 'gibs', slot: T - 600 });
    expect(computeGibsSlot(now - 60, null, now)).toEqual({ variant: 'gibs', slot: T + 1200 });
  });
});

describe('GibsTimelineSchema', () => {
  it('accepta la resposta del worker (color o null) i rebutja franges no numèriques', () => {
    const p = { latest: T, cadence: 600, source: 'caps', slots: [T - 600, T] };
    expect(GibsTimelineSchema.safeParse({ ir: p, colour: p }).success).toBe(true);
    expect(GibsTimelineSchema.safeParse({ ir: { ...p, source: 'computed' }, colour: null }).success).toBe(true);
    expect(GibsTimelineSchema.safeParse({ ir: { ...p, slots: ['x'] }, colour: null }).success).toBe(false);
    expect(GibsTimelineSchema.safeParse({ ir: p }).success).toBe(false);
  });
});

describe('HD_BOUNDS', () => {
  it('GOES i Himawari fins a 66,4°N (frontera de tessel·la), GOES fins a -180°', () => {
    expect(HD_BOUNDS.goes).toEqual([-180, -60, -20, 66.4]);
    expect(HD_BOUNDS.himawari).toEqual([80, -60, 180, 66.4]);
  });
});

describe('HdTimelineSchema', () => {
  it('accepta la resposta del worker i rebutja una capa desconeguda', () => {
    expect(HdTimelineSchema.safeParse({ layer: 'mtg', latest: T, cadence: 600, source: 'caps' }).success).toBe(true);
    expect(HdTimelineSchema.safeParse({ layer: 'goes', latest: T, cadence: 600, source: 'caps' }).success).toBe(false);
  });

  it('accepta el camp colour (franja o null) i un worker anterior sense', () => {
    const base = { layer: 'mtg', latest: T, cadence: 600, source: 'caps' };
    expect(HdTimelineSchema.safeParse({ ...base, colour: { latest: T, cadence: 600, source: 'caps' } }).success).toBe(true);
    expect(HdTimelineSchema.safeParse({ ...base, colour: null }).success).toBe(true);
    expect(HdTimelineSchema.safeParse({ ...base, colour: { latest: 'x' } }).success).toBe(false);
  });
});

describe('LightningLatestSchema', () => {
  it('franja o null', () => {
    expect(LightningLatestSchema.safeParse({ latest: T, cadence: 300, source: 'caps' }).success).toBe(true);
    expect(LightningLatestSchema.safeParse(null).success).toBe(true);
    expect(LightningLatestSchema.safeParse({ layer: 'mtg' }).success).toBe(false);
  });
});

describe('getNasaFiresWmsUrl', () => {
  it('demana els focs de NOAA-20 i NOAA-21 (Suomi NPP no en publica des del 2026-11-02) del dia anterior', () => {
    const url = new URL(getNasaFiresWmsUrl().replace('{bbox-epsg-3857}', '0,0,1,1'));
    expect(url.searchParams.get('LAYERS')).toBe('VIIRS_NOAA20_Thermal_Anomalies_375m_All,VIIRS_NOAA21_Thermal_Anomalies_375m_All');
    expect(url.href).not.toContain('SNPP');
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    expect(url.searchParams.get('TIME')).toBe(yesterday);
  });
});

describe('hdAgencyForPoint', () => {
  it('tria el satèl·lit que cobreix el lloc i el veu més de cara', () => {
    expect(hdAgencyForPoint(41.39, 2.17)).toBe('meteosat');   // Barcelona
    expect(hdAgencyForPoint(70.66, 23.68)).toBe('meteosat');  // Hammerfest (MTG fins a 72°N)
    expect(hdAgencyForPoint(-8.05, -34.9)).toBe('meteosat');  // Recife: dins de tots dos, Meteosat més a prop
    expect(hdAgencyForPoint(40.71, -74.01)).toBe('goes');     // Nova York
    expect(hdAgencyForPoint(21.31, -157.86)).toBe('goes');    // Honolulu (GOES-West)
    expect(hdAgencyForPoint(35.68, 139.69)).toBe('himawari'); // Tòquio
    expect(hdAgencyForPoint(-33.87, 151.21)).toBe('himawari'); // Sydney
  });

  it('fora de totes les zones, el satèl·lit de longitud més propera', () => {
    expect(hdAgencyForPoint(19.08, 72.88)).toBe('himawari'); // Bombai (entre 60°E i 80°E)
    expect(hdAgencyForPoint(78.22, 15.65)).toBe('meteosat'); // Svalbard (al nord de 72°N)
  });
});

describe('getCloudSource', () => {
  const base = { precip: true, satIR: false, hdGoes: false, hdMeteosat: false, hdHimawari: false, night: true, labels: false, nasaReal: false, nasaFires: false, terrain3D: false, lightning: true, hdColour: false, airmass: false, airmassSurface: false, temperatureUpper: false, temperatureMid: false, isobars: false, isobarsUpper: false };
  it('llegeix la font de núvols dels booleans', () => {
    expect(getCloudSource(base)).toBe('none');
    expect(getCloudSource({ ...base, satIR: true })).toBe('global');
    expect(getCloudSource({ ...base, hdGoes: true })).toBe('goes');
    expect(getCloudSource({ ...base, hdMeteosat: true })).toBe('meteosat');
    expect(getCloudSource({ ...base, hdHimawari: true })).toBe('himawari');
    expect(getCloudSource({ ...base, airmass: true })).toBe('airmass');
  });

  it("el radar s'obre a z7, a z5 amb un satèl·lit HD, les masses d'aire d'alçada o la temperatura a 850 hPa, i a z4 amb la de 500 hPa", () => {
    expect(radarOpeningZoom(base)).toBe(7);
    expect(radarOpeningZoom({ ...base, satIR: true, nasaReal: true })).toBe(7);
    expect(radarOpeningZoom({ ...base, hdMeteosat: true })).toBe(5);
    expect(radarOpeningZoom({ ...base, hdGoes: true, hdColour: true })).toBe(5);
    expect(radarOpeningZoom({ ...base, hdHimawari: true })).toBe(5);
    expect(radarOpeningZoom({ ...base, airmass: true })).toBe(5);
    // La temperatura en superfície es veu bé de prop.
    expect(radarOpeningZoom({ ...base, airmass: true, airmassSurface: true })).toBe(7);
    // La de 500 hPa: un embossament d'aire fred no es veuria de prop.
    expect(radarOpeningZoom({ ...base, airmass: true, airmassSurface: true, temperatureUpper: true })).toBe(4);
    // El nivell desat no compta si la temperatura no és la capa triada.
    expect(radarOpeningZoom({ ...base, satIR: true, temperatureUpper: true })).toBe(7);
    expect(radarOpeningZoom({ ...base, airmass: true, temperatureUpper: true })).toBe(5);
    // La de 850 hPa: la mateixa graella de 25 km, amb fronts de centenars de km.
    expect(radarOpeningZoom({ ...base, airmass: true, airmassSurface: true, temperatureMid: true })).toBe(5);
    expect(radarOpeningZoom({ ...base, satIR: true, temperatureMid: true })).toBe(7);
  });

  it('el nivell de la temperatura: 500 hPa, 850 hPa o 2 m', () => {
    expect(tempLevelOf(base)).toBe('surface');
    expect(tempLevelOf({ ...base, temperatureMid: true })).toBe('mid');
    expect(tempLevelOf({ ...base, temperatureUpper: true })).toBe('upper');
    // Si per algun motiu hi fossin tots dos, mana el de 500 hPa (el que hi havia abans).
    expect(tempLevelOf({ ...base, temperatureUpper: true, temperatureMid: true })).toBe('upper');
    const temp = { ...base, airmass: true, airmassSurface: true };
    expect(pressureTempMaxZoom(temp)).toBeNull();
    expect(pressureTempMaxZoom({ ...temp, temperatureMid: true })).toBe(5);
    expect(pressureTempMaxZoom({ ...temp, temperatureUpper: true })).toBe(4);
    expect(pressureTempMaxZoom({ ...base, temperatureUpper: true })).toBeNull();
    expect(hasUpperTemperature({ ...temp, temperatureMid: true })).toBe(false);
    expect(hasUpperTemperature({ ...temp, temperatureUpper: true })).toBe(true);
  });
});

// Aire fred en alçada (Airmass): MSG cada 15 min a la seva zona i el mosaic
// global cada 3 h a la resta i de reserva.
// Els valors de `worldview`, de les tessel·les reals de country-boundaries (22-12-2026).
describe('COUNTRY_OUTLINE_FILTER', () => {
  const { filter } = featureFilter(COUNTRY_OUTLINE_FILTER);
  const passes = (disputed: string, worldview: string) => filter({ zoom: 4 }, { type: 3, properties: { disputed, worldview } });

  it('hi surt cada país una vegada: els de «all» i els que són en una llista amb «US»', () => {
    expect(passes('false', 'all')).toBe(true);
    expect(passes('false', 'US')).toBe(true);
    expect(passes('false', 'AR,IN,MA,RS,RU,TR,US')).toBe(true); // El Japó, amb la meitat del món.
    expect(passes('false', 'AR,JP,MA,RS,RU,TR,US')).toBe(true); // La Xina i l'Índia.
    expect(passes('false', 'JP')).toBe(false); // El Japó, vist pel Japó.
    expect(passes('false', 'CN,JP')).toBe(false);
  });

  it('les zones en disputa no hi surten', () => {
    expect(passes('true', 'all')).toBe(false);
    expect(passes('true', 'AR,JP,MA,RS,RU,TR,US')).toBe(false);
  });
});

describe('withCloudSatellite', () => {
  const base = { precip: true, satIR: false, hdGoes: false, hdMeteosat: false, hdHimawari: false, night: true, labels: false, nasaReal: false, nasaFires: false, terrain3D: false, lightning: true, hdColour: true, airmass: false, airmassSurface: false, temperatureUpper: false, temperatureMid: false, isobars: false, isobarsUpper: false };
  it('canvia els núvols globals pel satèl·lit HD del lloc, en infraroig, i no toca res més', () => {
    const global = { ...base, satIR: true };
    expect(withCloudSatellite(global, 'meteosat')).toEqual({ ...base, hdMeteosat: true, hdColour: false });
    expect(withCloudSatellite(global, 'goes')).toEqual({ ...base, hdGoes: true, hdColour: false });
    expect(withCloudSatellite(global, 'himawari')).toEqual({ ...base, hdHimawari: true, hdColour: false });
    expect(global.satIR).toBe(true);
  });
  it("si l'usuari no té els núvols globals, no hi fa res", () => {
    for (const o of [base, { ...base, hdGoes: true }, { ...base, airmass: true }]) expect(withCloudSatellite(o, 'meteosat')).toBe(o);
  });
});

describe('withHdAgency: els «Núvols» en color, del satèl·lit que veu millor on mira el mapa', () => {
  const base = { ...DEFAULT_OVERLAYS, satIR: false };
  const at = (lat: number, lon: number) => {
    const nearest = hdAgencyForPoint(lat, lon);
    return { nearest, covered: hdCoversPoint(nearest, lat, lon) };
  };

  it('canvia de satèl·lit, i la resta de capes es queda igual', () => {
    const colour = { ...base, hdMeteosat: true };
    expect(withHdAgency(colour, at(41.4, 2.2))).toBe(colour);
    expect(withHdAgency(colour, at(40.7, -74))).toEqual({ ...base, hdGoes: true });
    expect(withHdAgency(colour, at(35.7, 139.7))).toEqual({ ...base, hdHimawari: true });
  });

  it("on no n'arriba cap (l'Índia, l'Àrtic), l'IR global", () => {
    for (const [lat, lon] of [[21.1, 79.1], [78.2, 15.6]]) expect(withHdAgency({ ...base, hdHimawari: true }, at(lat, lon))).toEqual({ ...base, satIR: true });
  });

  it('sense els núvols en color, res no canvia', () => {
    for (const o of [base, { ...base, satIR: true }, { ...base, airmass: true }]) expect(withHdAgency(o, at(40.7, -74))).toBe(o);
  });
});

describe('isMeteosatOnlyView', () => {
  it('només quan tot el que es veu és a la zona de Meteosat', () => {
    expect(isMeteosatOnlyView([-1, 40, 5, 43])).toBe(true);        // Catalunya, al zoom del radar
    expect(isMeteosatOnlyView([-38, 10, 58, 70])).toBe(true);      // Europa sencera
    expect(isMeteosatOnlyView([-45, 20, 50, 65])).toBe(false);     // en surt per l'oest
    expect(isMeteosatOnlyView([20, 60, 40, 74])).toBe(false);      // en surt pel nord
    expect(isMeteosatOnlyView([-77, 39, -71, 43])).toBe(false);    // Nova York
    expect(isMeteosatOnlyView([-180, -85, 180, 85])).toBe(false);  // el món
    expect(isMeteosatOnlyView([50, 0, -170, 40])).toBe(false);     // passa la línia de canvi de data
  });
  it('MSG, la reserva, no arriba al nord de 66,4°', () => {
    expect(isMeteosatOnlyView([25, 69, 27, 71])).toBe(true);
    expect(isMeteosatOnlyView([25, 69, 27, 71], 'msg')).toBe(false);
  });
});

describe('globalCloudTilePath', () => {
  it('codifica la font i el camí; sense tessel·la, la plantilla de Mapbox', () => {
    expect(globalCloudTilePath('https://api.librewxr.net', '/v2/satellite/1')).toBe('/sat/{z}/{x}/{y}.png?host=https%3A%2F%2Fapi.librewxr.net&path=%2Fv2%2Fsatellite%2F1');
    expect(globalCloudTilePath('https://api.librewxr.net', '/v2/satellite/1', '6/32/23')).toMatch(/^\/sat\/6\/32\/23\.png\?/);
  });
});

describe('airmassSourceForPoint', () => {
  it('MSG dins la seva zona (Europa, Àfrica); el mosaic a la resta', () => {
    expect(airmassSourceForPoint(41.4, 2.2)).toBe('msg'); // Barcelona
    expect(airmassSourceForPoint(-26.2, 28)).toBe('msg'); // Johannesburg
    expect(airmassSourceForPoint(40.7, -74)).toBe('ring'); // Nova York
    expect(airmassSourceForPoint(35.7, 139.7)).toBe('ring'); // Tòquio
    expect(airmassSourceForPoint(25.3, 51.5)).toBe('ring'); // Doha, a l'est de 45° E
    expect(airmassSourceForPoint(69.7, 19)).toBe('ring'); // Tromsø, al nord de 66,4°
  });

  it('el centre del mapa amb una volta de més (longitud fora de ±180°) es porta al seu lloc', () => {
    expect(airmassSourceForPoint(41.4, 362.2)).toBe('msg'); // Barcelona, una volta cap a l'est
    expect(airmassSourceForPoint(41.4, -357.8)).toBe('msg'); // Barcelona, una volta cap a l'oest
    expect(airmassSourceForPoint(35.7, -220.3)).toBe('ring'); // Tòquio passant per l'antimeridià
  });

  it('els límits de MSG cauen sobre fronteres de tessel·la de z3 (±45°) i sota 66,51°', () => {
    const [west, south, east, north] = HD_VARIANTS.airmassMsg.bounds!;
    expect(HD_VARIANTS.airmassMsg.minzoom).toBe(3);
    expect(west).toBeGreaterThan(-45);
    expect(east).toBeLessThan(45);
    expect(Math.floor((west + 180) / 45)).toBe(3);
    expect(Math.floor((east + 180) / 45)).toBe(4);
    expect(north).toBeLessThan(66.51);
    expect(south).toBeGreaterThan(-66.51);
  });
});

describe('computeAirmassSlot', () => {
  const R = Date.UTC(2026, 10, 15, 18, 0, 0) / 1000; // franja del mosaic (múltiple de 3 h)
  const M = R + 90 * 60; // 19:30, franja de MSG
  const latest = (t: number, cadence: number) => ({ latest: t, cadence, source: 'caps' as const });
  const timeline = { msg: latest(M, 900), ring: latest(R, 10800) };

  it('MSG: la quinzena del fotograma, sense passar de la més nova', () => {
    expect(computeAirmassSlot(M - 3600 + 14 * 60, timeline, 0, 'msg')).toEqual({ source: 'msg', variant: 'airmassMsg', slot: M - 3600 });
    expect(computeAirmassSlot(M + 20 * 60, timeline, 0, 'msg')).toEqual({ source: 'msg', variant: 'airmassMsg', slot: M });
  });

  it('mosaic: les 3 h del fotograma; el bucle comparteix una imatge o dues', () => {
    expect(computeAirmassSlot(R + 80 * 60, timeline, 0, 'ring')).toEqual({ source: 'ring', variant: 'airmassRing', slot: R });
    expect(computeAirmassSlot(R - 10 * 60, timeline, 0, 'ring')).toEqual({ source: 'ring', variant: 'airmassRing', slot: R - 10800 });
    // Un fotograma de després de les 21:00 amb el mosaic de les 21:00 encara per sortir.
    expect(computeAirmassSlot(R + 10800 + 600, timeline, 0, 'ring')).toEqual({ source: 'ring', variant: 'airmassRing', slot: R });
  });

  it('MSG endarrerit (null): el mosaic, també a la zona de MSG', () => {
    expect(computeAirmassSlot(M, { ...timeline, msg: null }, 0, 'msg')).toEqual({ source: 'ring', variant: 'airmassRing', slot: R });
  });

  it('fora de la zona de MSG no es fa servir MSG encara que el mosaic falti', () => {
    expect(computeAirmassSlot(M, { ...timeline, ring: null }, 0, 'ring')).toBeNull();
    expect(computeAirmassSlot(M, { msg: null, ring: null }, 0, 'msg')).toBeNull();
  });

  it('sense /airmass/latest: hora calculada (MSG ara − 30 min, mosaic ara − 90 min)', () => {
    const now = M + 14 * 60; // 19:44
    expect(computeAirmassSlot(now, null, now, 'msg')).toEqual({ source: 'msg', variant: 'airmassMsg', slot: M - 1800 }); // 19:14 → 19:00
    expect(computeAirmassSlot(now, null, now, 'ring')).toEqual({ source: 'ring', variant: 'airmassRing', slot: R }); // 18:14 → 18:00
    expect(computeAirmassSlot(M - 3600, null, now, 'msg')).toEqual({ source: 'msg', variant: 'airmassMsg', slot: M - 3600 });
  });
});

describe('airmassRestSlot', () => {
  const R = Date.UTC(2026, 11, 23, 21, 0, 0) / 1000;
  const M = R + 45 * 60;
  const latest = (t: number, cadence: number) => ({ latest: t, cadence, source: 'caps' as const });
  const timeline = { msg: latest(M, 900), ring: latest(R, 10800) };

  it('el mosaic de la mateixa hora que la imatge de MSG, sense passar del més nou', () => {
    expect(airmassRestSlot(M, timeline, 0, 'msg')).toBe(R);
    expect(airmassRestSlot(R - 60, timeline, 0, 'msg')).toBe(R - 10800);
    expect(airmassRestSlot(R + 4 * 3600, timeline, 0, 'msg')).toBe(R);
  });

  it('cap si la imatge principal ja és el mosaic, o si no n\'hi ha', () => {
    expect(airmassRestSlot(M, timeline, 0, 'ring')).toBeNull();
    expect(airmassRestSlot(M, { ...timeline, msg: null }, 0, 'msg')).toBeNull();
    expect(airmassRestSlot(M, { ...timeline, ring: null }, 0, 'msg')).toBeNull();
  });

  it('es veu quan el mapa passa de 45° O o de 45° E', () => {
    expect(seesAirmassRest([-10, 35, 15, 60])).toBe(false);
    expect(seesAirmassRest([-60, 20, 40, 70])).toBe(true);
    expect(seesAirmassRest([0, 20, 60, 70])).toBe(true);
    expect(seesAirmassRest([170, 20, -170, 70])).toBe(true);
  });
});

describe('AirmassLatestSchema', () => {
  const slot = { latest: 1794771000, cadence: 900, source: 'caps' };

  it('accepta les dues fonts, o qualsevol de les dues a null', () => {
    expect(AirmassLatestSchema.safeParse({ msg: slot, ring: { ...slot, cadence: 10800 } }).success).toBe(true);
    expect(AirmassLatestSchema.safeParse({ msg: null, ring: null }).success).toBe(true);
  });

  it('rebutja una resposta sense alguna font o amb un altre format', () => {
    expect(AirmassLatestSchema.safeParse({ msg: slot }).success).toBe(false);
    expect(AirmassLatestSchema.safeParse({ msg: slot, ring: { latest: 'ara' } }).success).toBe(false);
  });
});
