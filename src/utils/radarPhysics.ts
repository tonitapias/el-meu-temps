import type { Expression } from 'mapbox-gl';
import * as z from 'zod/mini';
import type { TempLevel } from './surfaceTemperature';

// --- SCHEMAS ---
export const RadarFrameSchema = z.object({
  time: z.nullable(z.number()),
  path: z.string(),
});

export const RainViewerResponseSchema = z.object({
  host: z.string(),
  radar: z.optional(z.object({
    past: z._default(z.array(RadarFrameSchema), []),
    nowcast: z._default(z.array(RadarFrameSchema), []),
  })),
  satellite: z.optional(z.object({
    infrared: z._default(z.array(RadarFrameSchema), []),
  })),
});

// --- TYPES ---
export type RadarFrame = z.infer<typeof RadarFrameSchema>;
export type BaseLayerType = 'dark' | 'light' | 'relief' | 'sat_optic' | 'black_marble';

export interface BaseLayerConfig {
  name: string;
  url: string;
  attribution: string;
}

// --- FONT ÚNICA DE VERITAT: Overlays ---
// Abans hi havia 4 formes estructurals diferents d'aquest mateix objecte
// disperses per useMapLifecycle, useCameraFlight, useRadarAnimation i
// RadarLayerMenu. Ara tots els hooks/components importen aquesta única
// interfície.
export interface Overlays {
  precip: boolean;
  satIR: boolean;
  hdGoes: boolean;
  hdMeteosat: boolean;
  hdHimawari: boolean;
  night: boolean;
  labels: boolean;
  nasaReal: boolean;
  nasaFires: boolean;
  terrain3D: boolean;
  // Llamps del Lightning Imager de MTG (Europa, Àfrica i Atlàntic).
  lightning: boolean;
  // Satèl·lit HD en color (GeoColour de Meteosat, GeoColor de GOES) en lloc
  // d'infraroig. Himawari no en té i continua en IR.
  hdColour: boolean;
  // Aire fred en alçada (Airmass RGB d'EUMETSAT). És una imatge opaca: mentre
  // és activa ocupa el lloc dels núvols (IR global o satèl·lit HD), que no es
  // dibuixen.
  airmass: boolean;
  // Dins de les Masses d'aire, «En superfície»: la temperatura a 2 m del model
  // (hooks/radar/useSurfaceTemperature.ts) en lloc de l'Airmass d'alçada.
  // Ocupa el mateix lloc (opaca, amb les línies de costa per sobre).
  airmassSurface: boolean;
  // Dins de la Temperatura (airmass + airmassSurface), en alçada: la de 500 hPa de l'ECMWF, per veure els
  // embossaments d'aire fred, o la de 850 hPa, la massa d'aire de baix (fronts, neu i calor), en lloc de la de 2 m.
  // Només una de les dues: les tria tempLevelOf, i el menú les canvia juntes.
  temperatureUpper: boolean;
  temperatureMid: boolean;
  // Isobares: pressió a nivell del mar de l'ECMWF (hooks/radar/useIsobars.ts),
  // per sobre del radar i sota els llamps i els noms.
  isobars: boolean;
  // Dins de les Isobares, «Isohipses · 500 hPa»: l'alçada del nivell de
  // 500 hPa, en decàmetres, en lloc de la pressió a nivell del mar.
  isobarsUpper: boolean;
}

// CORRECCIÓ (revisió Fase 3): es va intentar definir GeoFeatureCollection
// com a àlies directe de GeoJSON.FeatureCollection (namespace ambient de
// @types/geojson), assumint que seria resoluble transitivament via
// @types/mapbox-gl. La compilació real al projecte ha demostrat que aquest
// namespace NO és resoluble en aquest entorn concret. Es manté, doncs, una
// interfície pròpia i autònoma que no depèn de cap paquet de tipus extern
// — exactament com a l'original, però centralitzada en un únic lloc.
export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: { level: number };
    geometry: {
      type: 'Polygon';
      coordinates: number[][][];
    };
  }>;
}

// --- CONSTANTS NOVES (3D Terrain & Z-Layers) ---
// Polígons de països de Mapbox: el seu contorn és la costa i les fronteres.
export const MAPBOX_COUNTRIES_URL = 'mapbox://mapbox.country-boundaries-v1';
// Els països amb fronteres discutides hi surten repetits, un cop per punt de vista. `worldview` és «all» o una llista
// («AR,IN,MA,RS,RU,TR,US»). Fins al 22-12-2026 es comparava amb «US» sol, i faltava el contorn de 25 països: el Japó, la
// Xina, l'Índia, Corea del Sud, Rússia, Turquia, Grècia, l'Argentina, el Marroc...
export const COUNTRY_OUTLINE_FILTER = ['all',
  ['==', ['get', 'disputed'], 'false'],
  ['any', ['==', ['get', 'worldview'], 'all'], ['in', 'US', ['get', 'worldview']]]
];
export const MAPBOX_DEM_URL = 'mapbox://mapbox.mapbox-terrain-dem-v1';

export const Z_LAYERS = {
  PIS_1_TOPO: 'z-index-topo',
  PIS_2_SURFACE: 'z-index-nasa-fires',
  PIS_3_LOW_ATMOS: 'z-index-clouds',
  // Àncora entre l'IR global (per sota) i els satèl·lits HD en infraroig (per sobre): una imatge global afegida més tard
  // (n'hi ha una de nova cada hora) mai tapa la del satèl·lit triat.
  PIS_3B_HD_CLOUDS: 'z-index-hd-clouds',
  PIS_4_FILTER: 'layer-night',
  // Àncora del mosaic mundial de Masses d'aire que envolta la imatge de Meteosat (airmassRestSlot): sempre a sota d'aquesta.
  PIS_4A_AIRMASS_REST: 'z-index-airmass-rest',
  // Línies de costa i de fronteres que acompanyen les imatges que tapen el
  // mapa (showsCountryOutlines). Les capes d'Airmass
  // s'insereixen just sota aquesta, de manera que les línies sempre queden per
  // sobre de la imatge i per sota del radar.
  PIS_4B_OUTLINES: 'layer-outlines',
  PIS_5_HIGH_ATMOS: 'z-index-radar',
  // Àncora de la pluja d'ara en gris (projecció del radar): per sobre dels núvols i per sota de totes les imatges de pluja.
  PIS_5A_RAIN_NOW: 'z-index-rain-now',
  // Àncora entre el radar (per sota) i els llamps (per sobre): cada capa de
  // radar nova s'insereix just sota aquesta, i les de llamps just sota les
  // etiquetes, de manera que un fotograma de radar afegit més tard mai tapa
  // els llamps.
  PIS_5B_LIGHTNING: 'z-index-lightning',
  PIS_6_UI: 'layer-labels'
} as const;

// --- SATÈL·LITS HD ---
export type HdAgency = 'goes' | 'meteosat' | 'himawari';
// Les que arriben via NASA GIBS.
export type GibsAgency = Exclude<HdAgency, 'meteosat'>;

// Worker meteo-sat-proxy, amb domini propi des del 2026-11-02 (abans
// meteo-sat-proxy.tonitapias.workers.dev, que continua actiu per a les apps
// instal·lades que no s'han actualitzat i com a adreça de reserva durant els
// bloquejos de LaLiga). És l'adreça principal: les crides i les tessel·les fan
// servir la que respongui (services/satProxyBase.ts). VITE_SAT_PROXY_HOST: només
// per provar en local un worker de `wrangler dev` (p. ex. a
// .env.development.local, que no es puja); llavors no hi ha reserva.
export const SAT_PROXY_HOST: string = import.meta.env.VITE_SAT_PROXY_HOST || 'https://sat.meteotoniai.com';

// Límits MSG [oest, sud, est, nord]. Mapbox demana tessel·les SENCERES que
// toquin els límits, així que la vora real depèn del zoom: 66.4°N queda just
// per sota del 66.51°N, que és frontera de tessel·la a tots els zooms, així
// que la vora nord és 66.51°N a z2–z8. Més amunt MSG es converteix en franges
// de 14–19 km i de nit EUMETSAT pinta una franja blanca saturada a prop del
// limbe. Oest -40 (Açores senceres); est 60 per la mateixa franja a l'est.
const MSG_BOUNDS: [number, number, number, number] = [-40, -60, 60, 66.4];
// MTG té dades llegibles fins a 77°N entre 40°O i 40°E (71,4°N a 60°E): 72°N
// cobreix el Cap Nord (71,2°N) sense la franja del limbe.
const MTG_BOUNDS: [number, number, number, number] = [-40, -60, 60, 72];

// GOES i Himawari fins a 66,4°N, que queda just per sota del 66,51°N, frontera
// de tessel·la a tots els zooms (com MSG): més amunt el píxel s'estira
// (10–15 km) i la paleta de l'IR pinta de colors el terra glaçat de l'Àrtic.
// GOES arriba a -180° (GOES-West hi veu bé: Pacífic central fins a la línia de
// canvi de data, com Himawari per l'altre costat).
const GIBS_NORTH = 66.4;

// [oest, sud, est, nord] de cada font HD (hdCoversPoint). Meteosat = MTG (el més
// ampli); amb la reserva MSG la font fa servir MSG_BOUNDS (HD_VARIANTS).
export const HD_BOUNDS: Record<HdAgency, [number, number, number, number]> = {
  goes: [-180, -60, -20, GIBS_NORTH],
  meteosat: MTG_BOUNDS,
  himawari: [80, -60, 180, GIBS_NORTH]
};

// --- NÚVOLS: UNA SOLA FONT ---
// L'IR global (LibreWXR) i els tres satèl·lits HD són excloents, i RadarMap els
// escriu tots alhora (setCloudSource) als booleans d'Overlays, que és el que
// llegeixen els hooks. Al menú, l'IR global és «Núvols» en infraroig, i un
// satèl·lit HD, «Núvols» en color: quin satèl·lit, el que veu millor on mira el
// mapa (withHdAgency). L'Airmass (aire fred en alçada) i la temperatura són
// imatges opaques que ocupen el lloc dels núvols.
export type CloudSource = 'none' | 'global' | HdAgency | 'airmass';
// La resta de capes s'encenen i s'apaguen soles.
export type OverlayToggleKey = Exclude<keyof Overlays, 'satIR' | 'hdGoes' | 'hdMeteosat' | 'hdHimawari' | 'hdColour' | 'airmass'>;

export const getCloudSource = (o: Overlays): CloudSource =>
  o.airmass ? 'airmass'
    : o.hdMeteosat ? 'meteosat'
    : o.hdGoes ? 'goes'
      : o.hdHimawari ? 'himawari'
        : o.satIR ? 'global'
          : 'none';

/** Els «Núvols» són els d'un satèl·lit HD (en color), no l'IR global. */
export const isHdSource = (source: CloudSource): source is HdAgency =>
  source === 'meteosat' || source === 'goes' || source === 'himawari';

const onlyHdAgency = (agency: HdAgency) => ({
  hdMeteosat: agency === 'meteosat',
  hdGoes: agency === 'goes',
  hdHimawari: agency === 'himawari'
});

/** El satèl·lit HD que veu millor on mira el mapa (hdAgencyForPoint del centre) i si hi arriba (hdCoversPoint). */
export interface HdView {
  nearest: HdAgency;
  covered: boolean;
}

/**
 * Amb els «Núvols» en color, el satèl·lit és el que veu millor on mira el mapa: l'usuari no el tria. On no n'arriba cap
 * (l'Índia, l'Àrtic), l'IR global: amb el més proper, la vora de la seva imatge partia el mapa pel mig. La resta de capes no
 * canvien.
 */
export const withHdAgency = (o: Overlays, { nearest, covered }: HdView): Overlays => {
  const source = getCloudSource(o);
  if (!isHdSource(source) || (covered && source === nearest)) return o;
  return covered ? { ...o, ...onlyHdAgency(nearest) } : { ...o, satIR: true, hdMeteosat: false, hdGoes: false, hdHimawari: false };
};

/**
 * Les imatges que tapen el mapa porten les línies de costa i de fronteres: sense, no se sap on cau cada cosa. Són les
 * Masses d'aire i l'infraroig de GOES i d'Himawari, que NASA GIBS pinta de grisos opacs i colors vius. A través de
 * l'infraroig de Meteosat el mapa ja es veu, i el GeoColor és una foto de la Terra.
 */
export const showsCountryOutlines = (o: Overlays): boolean => {
  const source = getCloudSource(o);
  return source === 'airmass' || source === 'himawari' || (source === 'goes' && !o.hdColour);
};

/**
 * Les capes que es dibuixen quan els «Núvols» no surten de l'IR global, sinó d'un satèl·lit HD (useCloudSatellite).
 * Sempre en infraroig, com el global: el color és una fotografia opaca que taparia el mapa. L'elecció de l'usuari no
 * canvia: al menú i a les preferències continua sent «Núvols».
 */
export const withCloudSatellite = (o: Overlays, agency: HdAgency): Overlays =>
  getCloudSource(o) !== 'global' ? o : {
    ...o,
    satIR: false,
    ...onlyHdAgency(agency),
    hdColour: false
  };

// --- IR GLOBAL ---
/** L'IR global fa uns 8 km per píxel: més a prop, Mapbox amplia la tessel·la. */
export const GLOBAL_CLOUDS_MAX_ZOOM = 6;
/** Ruta del worker de satèl·lit d'una tessel·la de l'IR global («z/x/y», o la plantilla per a Mapbox). */
export const globalCloudTilePath = (host: string, framePath: string, tile = '{z}/{x}/{y}'): string =>
  `/sat/${tile}.png?host=${encodeURIComponent(host)}&path=${encodeURIComponent(framePath)}`;

// --- ZOOM DE LES CAPES ---
// El radar s'obre a z7 sobre el lloc, el zoom de la pluja. Els satèl·lits HD i
// les masses d'aire d'alçada fan uns 3 km per píxel, que és z5 amb tessel·les
// de 512 px: a z7 la imatge s'amplia 4 vegades i es veu borrosa (HD) o a blocs
// (Masses d'aire). Amb una d'aquestes capes, el mapa s'obre a z5, i en
// activar-ne una s'allunya fins aquí si mirava més a prop (useCameraFlight).
// La resta (IR global, foto NASA, llamps, temperatura en superfície) es veu bé
// a z7. La temperatura a 500 hPa, a z4: un embossament d'aire fred fa de 500 a
// 1.500 km, i a z7 (uns 60 km d'ample al mòbil) només es veuria una taca d'un
// sol color. A z4, al mòbil hi cap de la península a França; a l'ordinador,
// tot Europa. La de 850 hPa, a z5: és de la mateixa graella de 25 km, i els
// fronts i les llengües d'aire fred o càlid fan uns quants centenars de km.
export const RADAR_OPENING_ZOOM = 7;
export const COARSE_CLOUDS_MAX_ZOOM = 5;
export const UPPER_TEMP_MAX_ZOOM = 4;
export const MID_TEMP_MAX_ZOOM = 5;

export const hasCoarseClouds = (o: Overlays): boolean => {
  const source = getCloudSource(o);
  return source === 'airmass' ? !o.airmassSurface : source === 'meteosat' || source === 'goes' || source === 'himawari';
};

/** Nivell triat per a la Temperatura (es vegi o no): a 2 m, a 850 hPa o a 500 hPa. */
export const tempLevelOf = (o: Pick<Overlays, 'temperatureUpper' | 'temperatureMid'>): TempLevel =>
  o.temperatureUpper ? 'upper' : o.temperatureMid ? 'mid' : 'surface';

/** La capa de temperatura és la de 500 hPa. */
export const hasUpperTemperature = (o: Overlays): boolean => o.airmass && o.airmassSurface && tempLevelOf(o) === 'upper';

/** Zoom màxim de la temperatura en alçada que es veu (500 hPa: z4; 850 hPa: z5), o null si no se'n veu cap. */
export const pressureTempMaxZoom = (o: Overlays): number | null => {
  if (!o.airmass || !o.airmassSurface) return null;
  const level = tempLevelOf(o);
  return level === 'upper' ? UPPER_TEMP_MAX_ZOOM : level === 'mid' ? MID_TEMP_MAX_ZOOM : null;
};

export const radarOpeningZoom = (o: Overlays): number =>
  pressureTempMaxZoom(o) ?? (hasCoarseClouds(o) ? COARSE_CLOUDS_MAX_ZOOM : RADAR_OPENING_ZOOM);

// Longitud dels satèl·lits geostacionaris de cada font HD (GOES: East i West).
const HD_SUBPOINT_LONS: Record<HdAgency, number[]> = {
  meteosat: [0],
  goes: [-75.2, -137.2],
  himawari: [140.7]
};

const lonDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

// Satèl·lit HD per a un punt: d'entre els que el cobreixen (HD_BOUNDS), el que
// el veu més de cara (longitud més propera); fora de tots (l'Àrtic, l'Índia),
// el més proper. És el dels «Núvols» en color i el de les últimes 24 h.
/** El satèl·lit HD arriba a aquest punt. */
export const hdCoversPoint = (agency: HdAgency, lat: number, lon: number): boolean => {
  const [west, south, east, north] = HD_BOUNDS[agency];
  return lon >= west && lon <= east && lat >= south && lat <= north;
};
export const hdAgencyForPoint = (lat: number, lon: number): HdAgency => {
  const agencies = Object.keys(HD_BOUNDS) as HdAgency[];
  const distance = (a: HdAgency) => Math.min(...HD_SUBPOINT_LONS[a].map((l) => lonDistance(lon, l)));
  const pool = agencies.filter((a) => hdCoversPoint(a, lat, lon));
  return (pool.length ? pool : agencies).reduce((best, a) => (distance(a) < distance(best) ? a : best));
};

/** Tot el que es veu ([oest, sud, est, nord]) és a la zona de Meteosat: els «Núvols» en surten (useCloudSatellite). */
export const isMeteosatOnlyView = ([west, south, east, north]: [number, number, number, number], layer: 'mtg' | 'msg' = 'mtg'): boolean => {
  const [w, s, e, n] = layer === 'msg' ? MSG_BOUNDS : MTG_BOUNDS;
  return west <= east && west >= w && east <= e && south >= s && north <= n;
};

// Variant de la font HD: MTG (Meteosat-12, imatge cada 10 min), MTG en color
// (GeoColour), MSG (el Meteosat actual, reserva fins al 2027) o GIBS
// (GOES/Himawari via NASA, cada 10 min), en IR o en color (GeoColor, només
// GOES).
// Les d'Airmass (vegeu AIRMASS_SOURCES): MSG cada 15 min, el mosaic global
// cada 3 h i el mateix mosaic només fora de la zona de MSG (airmassRestSlot).
export type HdVariant = 'mtg' | 'mtgColour' | 'msg' | 'gibs' | 'gibsColour' | 'airmassMsg' | 'airmassRing' | 'airmassRest';

interface HdVariantConfig {
  cadenceSec: number;
  // Ruta del worker; GIBS hi afegeix l'agència i el producte
  // (hd/gibs/v1/goes/ir).
  route: string;
  gibsProduct?: 'ir' | 'colour';
  bounds?: [number, number, number, number];
  // Tessel·les de 256 px (GIBS) en lloc de 512: nivells de tessel·la un per
  // sobre del zoom del mapa. maxzoom: el nivell més alt que es demana (per
  // sobre, Mapbox amplia la tessel·la).
  tileSize?: 256 | 512;
  minzoom?: number;
  maxzoom?: number;
  saturation: number;
  contrast: number;
  brightnessMin: number;
  // Fotografia opaca (GeoColour) en lloc d'IR: opacitat pròpia i per sobre
  // del filtre de nit, perquè la imatge ja porta la nit (núvols IR sobre
  // llums de ciutat) i el filtre l'enfosquiria dues vegades.
  colour?: boolean;
}

// Pintura: MSG i MTG són IR en blanc i negre; MTG té ~20 % menys contrast a la
// part brillant i només apujar el contrast enfosqueix la meitat de la imatge,
// per això va amb una lluminositat mínima (simulat sobre tessel·les reals:
// talla menys núvols que MSG avui amb un 89–96 % del contrast percebut).
// GIBS ve amb una paleta realçada (verd/blau/vermell per a tempestes fortes)
// que la saturació -1 esborraria. GeoColour i GeoColor es mostren tal com
// vénen. GIBS va en tessel·les de 256 px (les del seu WMTS, vegeu el worker) i
// fins a la resolució real: el nivell 6 a l'IR (2 km) i el 7 a GeoColor
// (~1 km); més amunt Mapbox amplia sense demanar més tessel·les.
export const HD_VARIANTS: Record<HdVariant, HdVariantConfig> = {
  // maxzoom 6: 0,9 km per píxel a 41° N, i la imatge en fa uns 2. Al zoom del radar (z7), una quarta part de tessel·les.
  mtg: { cadenceSec: 600, route: 'hd/mtg/v1', bounds: MTG_BOUNDS, maxzoom: 6, saturation: -1, contrast: 0.47, brightnessMin: 0.16 },
  mtgColour: { cadenceSec: 600, route: 'hd/mtg/geocolour/v1', bounds: MTG_BOUNDS, saturation: 0, contrast: 0, brightnessMin: 0, colour: true },
  msg: { cadenceSec: 900, route: 'hd/meteosat', bounds: MSG_BOUNDS, saturation: -1, contrast: 0.3, brightnessMin: 0 },
  gibs: { cadenceSec: 600, route: 'hd/gibs/v1', gibsProduct: 'ir', tileSize: 256, minzoom: 3, maxzoom: 6, saturation: 0, contrast: 0.3, brightnessMin: 0 },
  gibsColour: { cadenceSec: 600, route: 'hd/gibs/v1', gibsProduct: 'colour', tileSize: 256, minzoom: 3, maxzoom: 7, saturation: 0, contrast: 0, brightnessMin: 0, colour: true },
  // Airmass de MSG, de 45° O a 45° E: Mapbox demana tessel·les SENCERES que
  // toquin els límits i ±45° és frontera de tessel·la a partir de z3 (per això
  // minzoom 3), de manera que la vora és neta a tots els zooms. Més enllà el
  // satèl·lit mira de biaix i l'aire sembla més fred (blavós) del que és, i
  // les tessel·les de la vora del disc arriben en PNG de ~0,5 MB. 66,4° queda
  // just sota la frontera de tessel·la de 66,51°, com a les altres capes HD.
  // 3 km de resolució real: per sobre de z5 (tessel·les de 512 px, ~1 km per
  // píxel a 40° N) Mapbox amplia sense demanar res més a EUMETSAT.
  // Amb el mapa allunyat del tot Mapbox demana el nivell 2: hi ha una capa de més (EXTRA_PARTS, a hdRaster.ts).
  airmassMsg: { cadenceSec: 900, route: 'airmass/v1/msg', bounds: [-44.9, -66.4, 44.9, 66.4], minzoom: 3, maxzoom: 5, saturation: 0, contrast: 0, brightnessMin: 0, colour: true },
  airmassRing: { cadenceSec: 10800, route: 'airmass/v1/ring', bounds: [-180, -66.4, 180, 66.4], minzoom: 2, maxzoom: 5, saturation: 0, contrast: 0, brightnessMin: 0, colour: true },
  // L'oest de la zona de MSG; l'est, a EXTRA_PARTS (hdRaster.ts). Mentre no es mira fora de la zona, cap de les dues demana res.
  airmassRest: { cadenceSec: 10800, route: 'airmass/v1/ring', bounds: [-180, -66.4, -45.1, 66.4], minzoom: 2, maxzoom: 5, saturation: 0, contrast: 0, brightnessMin: 0, colour: true }
};

// Ruta de les tessel·les d'una variant HD per a una agència.
// (Les d'Airmass no depenen de l'agència.)
export function hdRoute(variant: HdVariant, agency: HdAgency | 'airmass'): string {
  const cfg = HD_VARIANTS[variant];
  return cfg.gibsProduct ? `${cfg.route}/${agency}/${cfg.gibsProduct}` : cfg.route;
}

const positiveInt = () => z.int().check(z.positive());

const SlotLatestSchema = z.object({
  latest: positiveInt(),
  cadence: positiveInt(),
  source: z.enum(['caps', 'computed']),
});

// Resposta de /hd/meteosat/latest (worker meteo-sat-proxy): quina capa fa
// servir el worker (MTG, o MSG si MTG va endarrerit o l'interruptor ho
// força) i la franja més nova que es pot demanar. `colour`: la de GeoColour,
// null si no està disponible (llavors el mode color mostra l'IR); absent en
// un worker anterior.
export const HdTimelineSchema = z.extend(SlotLatestSchema, {
  layer: z.enum(['mtg', 'msg']),
  colour: z.optional(z.nullable(SlotLatestSchema)),
});
export type HdTimeline = z.infer<typeof HdTimelineSchema>;

// Resposta de /lightning/latest: null si el Lightning Imager va endarrerit
// més d'1 h (la capa i l'avís de llamps no es mostren).
export const LightningLatestSchema = z.nullable(SlotLatestSchema);
export type LightningLatest = z.infer<typeof LightningLatestSchema>;

// Resposta de /hd/goes/latest i /hd/himawari/latest: per a l'IR i el color
// (GeoColor; null a Himawari o si va endarrerit), les franges que GIBS té de
// les últimes 4 h (GIBS en salta alguna) fins a la més nova que es pot
// demanar.
const GibsProductTimelineSchema = z.extend(SlotLatestSchema, {
  slots: z.array(positiveInt()),
});
export const GibsTimelineSchema = z.object({
  ir: GibsProductTimelineSchema,
  colour: z.nullable(GibsProductTimelineSchema),
});
export type GibsTimeline = z.infer<typeof GibsTimelineSchema>;

// Sense /latest: una hora segura (ara − 30 min), com fa el mateix worker.
export const HD_COMPUTED_LAG_SEC = 1800;

const floorTo = (t: number, step: number) => Math.floor(t / step) * step;

// Franja Meteosat d'un fotograma de radar: la de la mateixa desena de minuts
// (quinzena amb MSG), o la més nova publicada si encara no hi és. Totes les
// franges són exactes al worker (memòria cau d'un any) i els fotogrames més
// nous que `latest` comparteixen una sola font. En color, GeoColour si el
// worker en dona franja (o si no s'ha pogut consultar: hora calculada); si la
// marca com a no disponible o fa servir MSG, l'IR.
export function computeMeteosatSlot(
  frameTime: number,
  timeline: HdTimeline | null,
  nowSec: number,
  colour: boolean = false
): { variant: 'mtg' | 'mtgColour' | 'msg'; slot: number } {
  const colourLatest = timeline?.colour;
  const useColour = colour && (timeline === null || (timeline.layer === 'mtg' && !!colourLatest));
  const variant = useColour ? 'mtgColour' : timeline?.layer ?? 'mtg';
  const source = useColour ? colourLatest : timeline;
  const cadence = source?.cadence ?? HD_VARIANTS[variant].cadenceSec;
  const latest = source ? floorTo(source.latest, cadence) : floorTo(nowSec - HD_COMPUTED_LAG_SEC, cadence);
  return { variant, slot: Math.min(floorTo(frameTime, cadence), latest) };
}

// --- LLAMPS (MTG Lightning Imager, àrea de llamps acumulada en 5 min) ---
export const LIGHTNING_STEP_SEC = 300;
export const LIGHTNING_ROUTE = 'lightning/v1';
// Camp de visió del Lightning Imager: Europa, Àfrica, l'Atlàntic i l'est de
// Sud-amèrica, amb el mateix nord que la capa HD.
export const LIGHTNING_BOUNDS: [number, number, number, number] = [-60, -60, 60, 72];

// Franges de llamps d'un fotograma de radar (cada 10 min): les dues de 5 min
// que l'envolten, [T − 5, T + 5), de manera que cada llamp surt en un sol
// fotograma del bucle. Sense passar de la més nova publicada; buit si el
// Lightning Imager no està disponible (`latest` null).
export function computeLightningSlots(frameTime: number, latest: LightningLatest | undefined, nowSec: number): number[] {
  if (latest === null) return [];
  const newest = latest ? floorTo(latest.latest, LIGHTNING_STEP_SEC) : floorTo(nowSec - HD_COMPUTED_LAG_SEC, LIGHTNING_STEP_SEC);
  const base = floorTo(frameTime, LIGHTNING_STEP_SEC);
  return [...new Set([base - LIGHTNING_STEP_SEC, base].map((s) => Math.min(s, newest)))];
}

// --- LLAMPS D'AMÈRICA (NOAA nowCOAST: xarxes de terra NLDN i GLD360) ---
// Densitat de llamps en finestres de 15 min etiquetades amb el FINAL, a
// l'oest de 60° O i al nord de 25° S: el worker retalla per aquesta línia les
// imatges de nowCOAST i les de MTG, que continua a l'est.
export const AMERICAS_LIGHTNING_STEP_SEC = 900;
export const AMERICAS_LIGHTNING_ROUTE = 'lightning/americas/v1';
export const AMERICAS_LIGHTNING_BOUNDS: [number, number, number, number] = [-180, -25, -60, 75];

// Finestra d'Amèrica d'un fotograma de radar: la que conté l'hora del
// fotograma, (F − 15 min, F], sense passar de la més nova publicada. Amb
// fotogrames cada 10 min, cada finestra surt en un o dos fotogrames. Buit si
// nowCOAST no està disponible (`latest` null).
export function computeAmericasLightningSlots(frameTime: number, latest: LightningLatest | undefined, nowSec: number): number[] {
  if (latest === null) return [];
  const step = AMERICAS_LIGHTNING_STEP_SEC;
  const newest = latest ? floorTo(latest.latest, step) : floorTo(nowSec - HD_COMPUTED_LAG_SEC, step);
  return [Math.min(Math.ceil(frameTime / step) * step, newest)];
}

// Sense /hd/{agència}/latest: una hora segura (ara − 40 min), com el worker.
export const GIBS_COMPUTED_LAG_SEC = 2400;

// Franja GOES/Himawari d'un fotograma de radar: la més nova que GIBS té fins a
// l'hora del fotograma (si n'hi falta una, l'anterior); un fotograma més antic
// que totes, la primera. En color, GeoColor si el worker en dona franges; si
// no (Himawari, GeoColor endarrerit o sense /latest), l'IR.
export function computeGibsSlot(
  frameTime: number,
  timeline: GibsTimeline | null,
  nowSec: number,
  colour: boolean = false
): { variant: 'gibs' | 'gibsColour'; slot: number } {
  const useColour = colour && !!timeline?.colour;
  const variant = useColour ? 'gibsColour' : 'gibs';
  const product = useColour ? timeline!.colour! : timeline?.ir;
  if (!product) {
    const cadence = HD_VARIANTS.gibs.cadenceSec;
    return { variant, slot: Math.min(floorTo(frameTime, cadence), floorTo(nowSec - GIBS_COMPUTED_LAG_SEC, cadence)) };
  }
  let slot: number | null = null;
  for (const s of product.slots) {
    if (s <= frameTime && s <= product.latest) slot = s;
  }
  return { variant, slot: slot ?? product.slots[0] ?? product.latest };
}

// --- AIRE FRED EN ALÇADA (AIRMASS RGB D'EUMETSAT) ---
// Dues fonts del worker (vegeu AIRMASS_SOURCES a meteo-sat-proxy): `msg`, el
// Meteosat de 0° cada 15 min, i `ring`, el mosaic de tots els geostacionaris
// cada 3 h, que cobreix la resta del món i fa de reserva de MSG. La imatge
// principal és d'una sola font, la d'on mira el mapa; amb la de MSG, el
// mosaic omple la resta del globus (airmassRestSlot).
export type AirmassSource = 'msg' | 'ring';

interface AirmassSourceConfig {
  // Ruta, cadència, límits i zooms: a HD_VARIANTS, com les capes HD.
  variant: 'airmassMsg' | 'airmassRing';
  // Sense /airmass/latest: marge des d'ara per a l'hora calculada.
  computedLagSec: number;
}

export const AIRMASS_SOURCES: Record<AirmassSource, AirmassSourceConfig> = {
  msg: { variant: 'airmassMsg', computedLagSec: HD_COMPUTED_LAG_SEC },
  ring: { variant: 'airmassRing', computedLagSec: 5400 }
};

// Resposta de /airmass/latest: la franja més nova de cada font. `msg` null si
// MSG va 90 min o més endarrerit (es mostra el mosaic); `ring` null si el
// mosaic fa 12 h que no surt.
export const AirmassLatestSchema = z.object({
  msg: z.nullable(SlotLatestSchema),
  ring: z.nullable(SlotLatestSchema),
});
export type AirmassLatest = z.infer<typeof AirmassLatestSchema>;

// Font d'Airmass per a un punt: MSG si cau dins la seva zona, el mosaic a la
// resta del món. La longitud es porta a [-180, 180): el centre del mapa pot
// passar de 180° si l'usuari el fa girar més d'una volta.
export const airmassSourceForPoint = (lat: number, lon: number): AirmassSource => {
  const [west, south, east, north] = HD_VARIANTS.airmassMsg.bounds!;
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped >= west && wrapped <= east && lat >= south && lat <= north ? 'msg' : 'ring';
};

// Font i franja d'Airmass d'un fotograma de radar. La font preferida (la del
// lloc) si el worker en dona franja; si MSG no en té, el mosaic. La franja és
// la del fotograma (quinzena de MSG, o les 3 h del mosaic) sense passar de la
// més nova publicada: amb el mosaic, tot el bucle sol compartir una imatge o
// dues. Sense /airmass/latest (`timeline` null), una hora calculada. null si
// no hi ha cap font disponible (la capa no es mostra).
export function computeAirmassSlot(
  frameTime: number,
  timeline: AirmassLatest | null,
  nowSec: number,
  preferred: AirmassSource
): { source: AirmassSource; variant: 'airmassMsg' | 'airmassRing'; slot: number } | null {
  const source: AirmassSource | null = timeline === null
    ? preferred
    : preferred === 'msg' && timeline.msg ? 'msg'
      : timeline.ring ? 'ring'
        : null;
  if (source === null) return null;
  const cfg = AIRMASS_SOURCES[source];
  const published = timeline?.[source];
  const cadence = published?.cadence ?? HD_VARIANTS[cfg.variant].cadenceSec;
  const latest = published ? floorTo(published.latest, cadence) : floorTo(nowSec - cfg.computedLagSec, cadence);
  return { source, variant: cfg.variant, slot: Math.min(floorTo(frameTime, cadence), latest) };
}

/**
 * Franja del mosaic que envolta la imatge de MSG d'una hora: la seva zona acaba a 45° O i a 45° E, i amb el mapa allunyat la resta
 * del globus quedava buida. Pot ser unes hores més antiga que la de MSG. null si la imatge principal ja és el mosaic, o si no
 * n'hi ha.
 */
export function airmassRestSlot(atSec: number, timeline: AirmassLatest | null, nowSec: number, preferred: AirmassSource): number | null {
  if (computeAirmassSlot(atSec, timeline, nowSec, preferred)?.source !== 'msg') return null;
  return computeAirmassSlot(atSec, timeline, nowSec, 'ring')?.slot ?? null;
}

/** El mapa ([oest, sud, est, nord]) ensenya alguna part d'est a oest de fora de la zona de MSG. */
export const seesAirmassRest = ([west, , east]: [number, number, number, number]): boolean => {
  const [w, , e] = HD_VARIANTS.airmassMsg.bounds!;
  return west > east || west < w || east > e;
};

// --- FÍSICA VISUAL I MATEMÀTIQUES ---

export const getNasaFiresDate = (): string => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().split('T')[0];
};

export const getBlackMarbleUrl = (): string => {
  return 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default//GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
};

// Focs actius VIIRS 375 m de NOAA-20 i NOAA-21 (dia i nit). Suomi NPP, el que
// hi havia abans, va deixar de publicar-ne el 2026-11-02: per a dates
// posteriors GIBS respon amb un error XML en lloc de la imatge.
export const NASA_FIRES_LAYERS = [
  'VIIRS_NOAA20_Thermal_Anomalies_375m_All',
  'VIIRS_NOAA21_Thermal_Anomalies_375m_All',
] as const;

export const getNasaFiresWmsUrl = (): string => {
  const dateStr = getNasaFiresDate();
  return `https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&LAYERS=${NASA_FIRES_LAYERS.join(',')}&VERSION=1.1.1&FORMAT=image/png&TRANSPARENT=true&WIDTH=512&HEIGHT=512&TIME=${dateStr}&SRS=EPSG:3857&BBOX={bbox-epsg-3857}`;
};

export const getRadOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp * 0.95,
    6, baseOp * 0.90,
    10, baseOp * 0.85,
    14, baseOp * 0.65,
    18, baseOp * 0.45
  ];
};

export const getSatOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp * 0.85,
    5, baseOp * 0.65,
    8, baseOp * 0.25,
    11, baseOp * 0.05,
    13, 0
  ];
};

// GeoColour (Meteosat HD en color) és una fotografia opaca: plena fins a z6,
// perquè l'IR (getSatOpacityExp) deixa veure el mapa base a través i, en una
// foto, això la rentaria; a partir d'aquí s'esvaeix cap al mapa base, que té
// més detall que la imatge de 0,5–1 km.
export const getHdColourOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp,
    6, baseOp * 0.95,
    8, baseOp * 0.6,
    10, baseOp * 0.2,
    12, 0
  ];
};

// Airmass: imatge opaca de gran escala (3 km). Plena fins a z7, que és on es
// llegeixen les masses d'aire; més a prop s'esvaeix a poc a poc cap al mapa
// base sense desaparèixer, perquè de prop encara diu quin aire hi ha a sobre.
export const getAirmassOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp * 0.92,
    7, baseOp * 0.88,
    10, baseOp * 0.6,
    13, baseOp * 0.35
  ];
};

export const getNightOpacityExp = (isDark: boolean): Expression => {
  const baseOp = isDark ? 0.78 : 0.48;
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp,
    6, baseOp * 0.65,
    11, 0
  ];
};

export const getBlackMarbleOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp,
    5, baseOp * 0.9,
    8, baseOp * 0.3,
    10, 0
  ];
};

// Foto NASA en color real (layer-nasa-real): sencera fins a aquest zoom, el
// detall màxim que en serveix el proxy (maxzoom 8), i esvaïda del tot dos
// nivells més amunt.
export const NASA_REAL_FULL_OPACITY_ZOOM = 8;

export const getNasaFiresOpacityExp = (baseOp: number): Expression => {
  return [
    'interpolate', ['linear'], ['zoom'],
    2, baseOp,
    8, baseOp * 0.9,
    14, baseOp * 0.8,
    18, baseOp * 0.6
  ];
};

// =========================================================================
// MOTOR ASTRONÒMIC ÚNIC (Alt Rendiment V8 Math)
// Abans: aquesta mateixa seqüència de càlcul (dia julià, anomalia mitjana,
// equació del centre, longitud eclíptica, declinació, ascensió recta) estava
// duplicada literalment en 3 llocs (aquí dues vegades i a useAstroEngine.ts
// una tercera). Ara hi ha un únic punt de veritat: computeSolarEphemeris.
// =========================================================================

interface SolarEphemeris {
  sunDec: number;   // Declinació solar, en radians
  sunRA: number;    // Ascensió recta solar, en radians
  gmstDeg: number;  // Temps sideral mitjà de Greenwich, en graus
}

const computeSolarEphemeris = (timestamp: number): SolarEphemeris => {
  const PI = Math.PI;
  const rad = PI / 180;
  const deg = 180 / PI;

  const jd = timestamp / 86400000 + 2440587.5;
  const d = jd - 2451545.0;

  const M = (357.5291 + 0.98560028 * d) * rad;
  const sinM = Math.sin(M);
  const C = (1.9148 * sinM + 0.0200 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) * rad;
  const L = ((280.4665 + 0.98564736 * d + C * deg) % 360) * rad;
  const e = 23.439 * rad;

  const sinL = Math.sin(L);
  const cosL = Math.cos(L);
  const sunDec = Math.asin(Math.sin(e) * sinL);
  const sunRA = Math.atan2(Math.cos(e) * sinL, cosL);

  const gmstDeg = (280.46061837 + 360.98564736629 * d) % 360;

  return { sunDec, sunRA, gmstDeg };
};

/**
 * Calcula l'altitud i l'azimut solar (en graus) per a un instant i una
 * coordenada geogràfica concreta. Substitueix la funció local `getSunAltitude`
 * que abans vivia duplicada dins useAstroEngine.ts.
 */
export const getSunAltAz = (timestamp: number, lat: number, lon: number): { altitude: number; azimuth: number } => {
  const PI = Math.PI;
  const rad = PI / 180;
  const deg = 180 / PI;

  const { sunDec, sunRA, gmstDeg } = computeSolarEphemeris(timestamp);

  let lmstDeg = (gmstDeg + lon) % 360;
  if (lmstDeg < 0) lmstDeg += 360;
  const lmstRad = lmstDeg * rad;

  const hourAngle = lmstRad - sunRA;
  const latRad = lat * rad;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinSunDec = Math.sin(sunDec);
  const cosSunDec = Math.cos(sunDec);

  const sinAlt = sinLat * sinSunDec + cosLat * cosSunDec * Math.cos(hourAngle);
  const alt = Math.asin(sinAlt);

  const cosAlt = Math.cos(alt);
  const cosAz = cosAlt === 0 ? 0 : (sinSunDec - sinLat * sinAlt) / (cosLat * cosAlt);
  const safeCosAz = Math.max(-1, Math.min(1, cosAz));
  let az = Math.acos(safeCosAz);

  if (Math.sin(hourAngle) > 0) {
    az = 2 * PI - az;
  }

  return { altitude: alt * deg, azimuth: az * deg };
};

/** Longitud subsolar (radians), normalitzada a [-PI, PI]. Ús: terminador de nit. */
export const getSubsolarLongitude = (timestamp: number): number => {
  const PI = Math.PI;
  const rad = PI / 180;
  const { sunRA, gmstDeg } = computeSolarEphemeris(timestamp);
  const gmst = gmstDeg * rad;

  let sunLon = sunRA - gmst;
  while (sunLon < -PI) sunLon += 2 * PI;
  while (sunLon > PI) sunLon -= 2 * PI;
  return sunLon;
};

/** Declinació subsolar (radians). Ús: terminador de nit. */
export const getSubsolarDeclination = (timestamp: number): number => {
  return computeSolarEphemeris(timestamp).sunDec;
};

export const getSunLightConfig = (timestamp: number, lat: number, lon: number): { position: [number, number, number], intensity: number } => {
  const { altitude: altDeg, azimuth: azDeg } = getSunAltAz(timestamp, lat, lon);

  // Traducció al Motor 3D de Mapbox
  const polar = Math.max(0, Math.min(90, 90 - altDeg));

  // Intensitat de la llum solar segons elevació
  let intensity = 0.15; // Llum nocturna base
  if (altDeg > 0) {
    intensity = 0.15 + (0.7 * Math.min(1, altDeg / 25));
  }

  return {
    position: [1.5, azDeg, polar],
    intensity: intensity
  };
};

export const computeNightFeatures = (timestamp: number): GeoFeatureCollection => {
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;

  const sunDec = getSubsolarDeclination(timestamp);
  const sunLon = getSubsolarLongitude(timestamp);

  const coords: number[][] = [];
  const safeSunDec = sunDec === 0 ? 0.000001 : sunDec;
  const tanSafeSunDec = Math.tan(safeSunDec);

  if (safeSunDec > 0) {
    coords.push([-180, -90], [180, -90]);
    for (let lonDeg = 180; lonDeg >= -180; lonDeg -= 1) {
      const lon = lonDeg * rad;
      const lat = Math.atan(-Math.cos(lon - sunLon) / tanSafeSunDec);
      coords.push([lonDeg, lat * deg]);
    }
    coords.push([-180, -90]);
  } else {
    coords.push([180, 90], [-180, 90]);
    for (let lonDeg = -180; lonDeg <= 180; lonDeg += 1) {
      const lon = lonDeg * rad;
      const lat = Math.atan(-Math.cos(lon - sunLon) / tanSafeSunDec);
      coords.push([lonDeg, lat * deg]);
    }
    coords.push([180, 90]);
  }

  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { level: 0 }, geometry: { type: 'Polygon', coordinates: [coords] } }]
  };
};