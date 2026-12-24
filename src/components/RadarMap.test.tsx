// src/components/RadarMap.test.tsx
// RadarMap sencer (hooks reals) amb un mapbox-gl fals: comprova el cicle de
// vida de les capes sense WebGL — pèrdua de context, cost per tick de
// l'animació i vol de càmera en activar un satèl·lit HD.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within, cleanup } from '@testing-library/react';
import RadarMap from './RadarMap';
import { isWorkerReachable } from '../services/workerReachability';
import { resetSatProxyBase, SAT_PROXY_FALLBACK_URL, SAT_PROXY_PRIMARY_URL } from '../services/satProxyBase';
import { WORKER_RECHECK_MIN_MS } from '../services/workerBase';
import { CLOUD_RECHECK_MS } from '../hooks/radar/useCloudSatellite';
import { TRANSLATIONS } from '../translations';
import { placeZone } from '../utils/placeClock';
import { computeNightFeatures } from '../utils/radarPhysics';
import { satelliteHistorySteps } from '../utils/satelliteHistory';

// Els textos que veu l'usuari, en català (l'idioma per defecte del radar, src/i18n.ts).
const CA = TRANSLATIONS.ca;

interface FakeLayer { id: string; paint: Record<string, unknown>; layout: Record<string, unknown> }
interface FakeMapInstance {
  layers: FakeLayer[];
  sources: Map<string, unknown>;
  counters: { setTerrain: number; setFog: number };
  lastTerrain: unknown;
  flights: Record<string, unknown>[];
  jumps: Record<string, unknown>[];
  zoom: number;
  options?: { projection?: { name: string }; maxTileCacheSize?: number };
  // On mira el mapa (getCenter): per defecte, Barcelona.
  center: { lng: number; lat: number };
  errors: string[];
  // Sufixos d'id de font (p. ex. una franja HD) que encara no han carregat.
  loading: Set<string>;
  emit: (ev: string, e?: unknown) => void;
}

vi.mock('mapbox-gl', () => {
  type Handler = (e?: unknown) => void;
  class FakeMap {
    layers: FakeLayer[] = [];
    sources = new Map<string, unknown>();
    handlers: Record<string, Handler[]> = {};
    onceHandlers: Record<string, Handler[]> = {};
    counters = { setTerrain: 0, setFog: 0 };
    lastTerrain: unknown = undefined;
    flights: Record<string, unknown>[] = [];
    zoom = 7;
    errors: string[] = [];
    loading = new Set<string>();
    constructor(readonly options?: { zoom?: number }) {
      if (typeof options?.zoom === 'number') this.zoom = options.zoom;
      const g = globalThis as unknown as { __radarTestMaps: FakeMap[]; __radarTestNoWebgl?: boolean };
      if (g.__radarTestNoWebgl) throw new Error('Failed to initialize WebGL.');
      (g.__radarTestMaps ||= []).push(this);
    }
    on(ev: string, cb: Handler) { (this.handlers[ev] ||= []).push(cb); return this; }
    off(ev: string, cb: Handler) { this.handlers[ev] = (this.handlers[ev] || []).filter((h) => h !== cb); return this; }
    once(ev: string, cb: Handler) { (this.onceHandlers[ev] ||= []).push(cb); return this; }
    emit(ev: string, e?: unknown) {
      (this.handlers[ev] || []).forEach((h) => h(e));
      const once = this.onceHandlers[ev] || [];
      this.onceHandlers[ev] = [];
      once.forEach((h) => h(e));
    }
    addControl() { return this; }
    remove() {}
    addSource(id: string, spec: unknown) {
      if (this.sources.has(id)) throw new Error(`There is already a source with ID "${id}".`);
      // Com RasterTileSource#setTiles; no enumerable, perquè les proves comparen l'especificació.
      if (spec && typeof spec === 'object' && 'tiles' in spec) {
        Object.defineProperty(spec, 'setTiles', { value(this: { tiles: string[] }, tiles: string[]) { this.tiles = tiles; return this; } });
      }
      // GeoJSONSource#setData: l'ombra de la nit.
      if (spec && typeof spec === 'object' && 'data' in spec) {
        Object.defineProperty(spec, 'setData', { value(this: { data: unknown }, data: unknown) { this.data = data; } });
      }
      this.sources.set(id, spec);
    }
    getSource(id: string) { return this.sources.get(id); }
    getStyle() { return { sources: Object.fromEntries(this.sources) }; }
    isSourceLoaded(id: string) { return this.sources.has(id) && ![...this.loading].some((s) => id.endsWith(s)); }
    removeSource(id: string) { this.sources.delete(id); }
    addLayer(layer: { id: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> }, beforeId?: string) {
      if (this.getLayer(layer.id)) throw new Error(`Layer "${layer.id}" already exists`);
      const l = { id: layer.id, paint: { ...(layer.paint || {}) }, layout: { ...(layer.layout || {}) } };
      const idx = beforeId ? this.layers.findIndex((x) => x.id === beforeId) : -1;
      if (beforeId && idx < 0) { this.errors.push(`addLayer before missing ${beforeId}`); return; }
      if (idx >= 0) this.layers.splice(idx, 0, l); else this.layers.push(l);
    }
    getLayer(id: string) { return this.layers.find((l) => l.id === id); }
    removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
    setPaintProperty(id: string, k: string, v: unknown) {
      const l = this.getLayer(id);
      if (!l) { this.errors.push(`setPaint missing ${id}`); return; }
      l.paint[k] = v;
    }
    setLayoutProperty(id: string, k: string, v: unknown) {
      const l = this.getLayer(id);
      if (!l) { this.errors.push(`setLayout missing ${id}`); return; }
      l.layout[k] = v;
    }
    center = { lng: 2.17, lat: 41.4 }; // Barcelona
    getCenter() { return this.center; }
    getZoom() { return this.zoom; }
    // Vista al voltant del centre (la temperatura i les isotermes llegeixen la zona que es veu).
    getBounds() {
      const half = 2.5 * 2 ** (7 - this.zoom);
      const { lng, lat } = this.center;
      return { getWest: () => lng - half, getEast: () => lng + half, getSouth: () => lat - half / 2, getNorth: () => lat + half / 2 };
    }
    setFog() { this.counters.setFog++; }
    setLights() {}
    setTerrain(t: unknown) { this.counters.setTerrain++; this.lastTerrain = t; }
    flyTo(o: Record<string, unknown>) { this.flights.push(o); }
    jumps: Record<string, unknown>[] = [];
    jumpTo(o: Record<string, unknown>) { this.jumps.push(o); }
    triggerRepaint() {}
  }
  class Control { constructor(_o?: unknown) {} }
  // El marcador del valor d'un punt: l'element va al document (on Mapbox el posaria dins el mapa).
  class FakeMarker {
    el: HTMLElement;
    lngLat: unknown = null;
    constructor(o: { element: HTMLElement }) { this.el = o.element; }
    setLngLat(l: unknown) { this.lngLat = l; this.el.dataset.lngLat = JSON.stringify(l); return this; }
    addTo() { document.body.appendChild(this.el); return this; }
    remove() { this.el.remove(); return this; }
  }
  const mapboxgl = { Map: FakeMap, NavigationControl: Control, GeolocateControl: Control, Marker: FakeMarker, accessToken: '' };
  return { default: mapboxgl };
});

// LibreWXR "encallat" (useRadarSources): sense tessel·les reals a jsdom, el
// canvi entre la primera i l'última imatge el dona la prova. Per defecte, no
// es pot mesurar (null): LibreWXR.
const tilePixels = vi.hoisted(() => ({ read: null as ((url: string) => [number, number, number, number]) | null }));
const frameChange = vi.hoisted(() => ({ byHost: {} as Record<string, { wet: number; changed: number } | null> }));
// El mapa de vent té els seus tests (utils/windField.test.ts); aquí només compta que la pestanya canviï el mapa.
const windProbe = vi.hoisted(() => ({
  state: 'off' as 'off' | 'loading' | 'ready' | 'error',
  readyAtSec: null as number | null,
  sampleAt: vi.fn(async (_lat: number, _lon: number) => null as unknown)
}));
vi.mock('../hooks/radar/useWindField', () => ({
  useWindField: () => ({ state: windProbe.state, label: null, validSec: null, readyAtSec: windProbe.readyAtSec, chain: null, sampleAt: windProbe.sampleAt })
}));
// Les hores de les barres de previsió, sense preguntar fins on arriba el model.
const tempSteps = vi.hoisted(() => ({ surface: [] as number[], mid: [] as number[], rain: [] as number[] }));
vi.mock('../hooks/radar/useForecastTimeline', () => ({
  useWindTimeline: (_enabled: boolean, nowSec: number) => [nowSec],
  useRainTimeline: () => tempSteps.rain,
  useTemperatureTimeline: (_enabled: boolean, _nowSec: number, level: string) => (level === 'mid' ? tempSteps.mid : tempSteps.surface)
}));
// La temperatura i les isobares són les de debò, llevat que una prova hi posi un doble (sempre el mateix tota la prova).
const tempProbe = vi.hoisted(() => ({
  fake: null as null | ((p: { frameTimestamp: number | null; level?: string; prefetchSecs?: ReadonlyArray<number> }) => unknown),
  isobars: null as null | ((p: { frameTimestamp: number | null; enabled: boolean }) => unknown)
}));
vi.mock('../hooks/radar/useSurfaceTemperature', async (orig) => {
  const real = await orig<typeof import('../hooks/radar/useSurfaceTemperature')>();
  const useSurfaceTemperature: typeof real.useSurfaceTemperature = (p) =>
    (tempProbe.fake ? tempProbe.fake(p) as ReturnType<typeof real.useSurfaceTemperature> : real.useSurfaceTemperature(p));
  return { ...real, useSurfaceTemperature };
});
vi.mock('../hooks/radar/useIsobars', async (orig) => {
  const real = await orig<typeof import('../hooks/radar/useIsobars')>();
  const useIsobars: typeof real.useIsobars = (p) => (tempProbe.isobars ? tempProbe.isobars(p) as ReturnType<typeof real.useIsobars> : real.useIsobars(p));
  return { ...real, useIsobars };
});

vi.mock('../utils/radarSampling', async (orig) => ({
  ...(await orig<typeof import('../utils/radarSampling')>()),
  measureFrameChange: vi.fn(async (source: { host: string }) => frameChange.byHost[source.host] ?? null),
  // La pluja que llegeix la barra, per tessel·la (jsdom no en pot descodificar cap): per defecte, no es pot llegir.
  fetchTilePixel: vi.fn(async (url: string) => (tilePixels.read ? tilePixels.read(url) : null))
}));

// Dades sintètiques amb la forma de weather-maps.json: radar cada 10 min i
// satèl·lit IR cada 20 min (LibreWXR); RainViewer sense satèl·lit.
const T0 = 1791144600;
const radarFrames = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => ({ time: T0 + i * 600, path: `/v2/radar/${prefix}${T0 + i * 600}` }));
const LIBREWXR = {
  host: 'https://api.librewxr.net',
  radar: { past: radarFrames(12, ''), nowcast: [] },
  satellite: { infrared: Array.from({ length: 6 }, (_, i) => T0 + i * 1200).map((t) => ({ time: t, path: `/v2/satellite/${t}` })) },
};
const RAINVIEWER = { host: 'https://tilecache.rainviewer.com', radar: { past: radarFrames(12, 'rv'), nowcast: [] }, satellite: { infrared: [] } };
// /hd/meteosat/latest del worker: per defecte MTG amb l'última imatge 3
// fotogrames abans del més nou. 'fail' = error de xarxa; una promesa = resposta
// que encara no ha arribat.
const MTG_LATEST = T0 + 8 * 600;
let hdLatest: unknown;
// /airmass/latest: MSG (cada 15 min) i el mosaic global (cada 3 h).
const AIRMASS_MSG_LATEST = Math.floor((T0 + 90 * 60) / 900) * 900;
const AIRMASS_RING_LATEST = Math.floor(T0 / 10800) * 10800;
let airmassLatest: unknown;
// 'fail' = LibreWXR no respon (HTTP 503).
let libreWxr: typeof LIBREWXR | 'fail';
// LibreWXR publica la llista però les tessel·les no arriben: el worker hi respon la imatge transparent (68 bytes).
let cloudTilesDown: boolean;
// El mateix, amb EUMETSAT.
let meteosatTilesDown: boolean;
// /lightning/latest: per defecte, l'última franja de llamps 5 min després del
// fotograma 9 (els dos més nous comparteixen aquesta).
const LIGHTNING_LATEST = T0 + 9 * 600 + 300;
let lightningLatest: unknown;
// /lightning/americas/latest (nowCOAST, finestres de 15 min etiquetades amb el
// final): per defecte la que acaba al fotograma 8 (T0 + 300 és múltiple de 900).
const AMERICAS_LATEST = T0 + 8 * 600;
let americasLatest: unknown;
const isMtgLightning = (id: string) => !id.startsWith('ltg-layer-am-');
// /hd/goes/latest i /hd/himawari/latest: franges de GIBS cada 10 min amb un
// forat (com els que té GIBS), l'IR fins 2 fotogrames abans del més nou i
// GeoColor fins a 4 (Himawari, sense color). 'fail' = error de xarxa.
const GIBS_IR_LATEST = T0 + 9 * 600;
const GIBS_COLOUR_LATEST = T0 + 7 * 600;
const GIBS_GAP = T0 + 4 * 600;
const gibsSlots = (latest: number) =>
  Array.from({ length: 14 }, (_, i) => T0 - 1200 + i * 600).filter((s) => s <= latest && s !== GIBS_GAP);
let gibsLatest: unknown;
let gibsCalls: string[];

const maps = () => (globalThis as unknown as { __radarTestMaps: FakeMapInstance[] }).__radarTestMaps;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function opacityAtZoom3(layer: FakeLayer): number {
  const v = layer.paint['raster-opacity'];
  if (typeof v === 'number') return v;
  return Array.isArray(v) ? Number(v[4]) : 0; // primer valor de l'interpolate (z2)
}
const ids = (m: FakeMapInstance, prefix: string) => m.layers.filter((l) => l.id.startsWith(prefix));
const visibleTargets = (m: FakeMapInstance, prefix: string, min: number) =>
  ids(m, prefix).filter((l) => l.layout.visibility === 'visible' && opacityAtZoom3(l) > min).map((l) => l.id);

function renderRadar() {
  render(<RadarMap lat={41.4} lon={2.17} view="radar" windOpenedAtSec={0} showLayerMenu={true} setShowLayerMenu={() => {}} />);
  return maps()[maps().length - 1];
}
async function mountRadar() {
  const map = renderRadar();
  await act(async () => { map.emit('load'); await sleep(30); });
  return map;
}
// El menú de capes té dues pestanyes (Meteo · Mapa): si el control no és a la pestanya oberta, s'obre l'altra.
const press = async (role: 'radio' | 'button' | 'tab', name: string | RegExp) => {
  if (role !== 'tab' && !screen.queryByRole(role, { name })) {
    const other = screen.queryAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') !== 'true');
    if (other) await act(async () => { fireEvent.click(other); await sleep(10); });
  }
  await act(async () => { fireEvent.click(screen.getByRole(role, { name })); await sleep(20); });
};
// «Núvols» en color (satèl·lit HD): el satèl·lit el posa l'app, el que veu millor on mira el mapa, i per això la prova hi va
// abans, com si l'usuari hi hagués arrossegat el mapa.
const SEEN_FROM = { Meteosat: { lng: 2.17, lat: 41.4 }, GOES: { lng: -95, lat: 38 }, Himawari: { lng: 135, lat: 35 } };
const IR = 'Infraroig es veu el mapa';
const COLOUR = 'Color com una foto';
const lookFrom = async (m: FakeMapInstance, sat: keyof typeof SEEN_FROM) => {
  m.center = SEEN_FROM[sat];
  await act(async () => { m.emit('moveend'); await sleep(20); });
};
const hd = async (sat: keyof typeof SEEN_FROM) => {
  await lookFrom(maps()[maps().length - 1], sat);
  if (!screen.queryByRole('radiogroup', { name: 'Com es veuen els núvols' })) await press('radio', 'Núvols');
  if (screen.getByRole('radio', { name: COLOUR }).getAttribute('aria-checked') !== 'true') await press('radio', COLOUR);
};
// Les masses d'aire i la temperatura a 850 i 500 hPa són a «En altura», que comença plegada.
const pressAloft = async (name: string | RegExp) => {
  if (!screen.queryByRole('radio', { name })) await press('button', /^En altura/);
  await press('radio', name);
};
// Les imatges noves entren soles amb el radar obert: s'avança el rellotge més enllà de la memòria de useRadarData i es torna
// a l'app. El rellotge no torna enrere entre proves: la memòria és del mòdul.
let clockAheadMs = 0;
const realNow = Date.now.bind(Date);
const refreshRadar = async (aheadMs = 6 * 60_000) => {
  clockAheadMs += aheadMs;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await sleep(40); });
};
const layer = (m: FakeMapInstance, id: string) => m.layers.find((l) => l.id === id);

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockAheadMs);
  (globalThis as unknown as { __radarTestMaps: FakeMapInstance[] }).__radarTestMaps = [];
  // Les capes triades es desen (radarLayerPrefs): cada prova comença de zero.
  window.localStorage.clear();
  hdLatest = { layer: 'mtg', latest: MTG_LATEST, cadence: 600, source: 'caps' };
  lightningLatest = { latest: LIGHTNING_LATEST, cadence: 300, source: 'caps' };
  americasLatest = { latest: AMERICAS_LATEST, cadence: 900, source: 'caps' };
  gibsLatest = {
    ir: { latest: GIBS_IR_LATEST, cadence: 600, source: 'caps', slots: gibsSlots(GIBS_IR_LATEST) },
    colour: { latest: GIBS_COLOUR_LATEST, cadence: 600, source: 'caps', slots: gibsSlots(GIBS_COLOUR_LATEST) },
  };
  airmassLatest = {
    msg: { latest: AIRMASS_MSG_LATEST, cadence: 900, source: 'caps' },
    ring: { latest: AIRMASS_RING_LATEST, cadence: 10800, source: 'caps' },
  };
  gibsCalls = [];
  libreWxr = LIBREWXR;
  cloudTilesDown = false;
  meteosatTilesDown = false;
  frameChange.byHost = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/hd/meteosat/latest')) {
      const body = await hdLatest;
      if (body === 'fail') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (u.includes('/hd/goes/latest') || u.includes('/hd/himawari/latest')) {
      gibsCalls.push(u);
      const body = await gibsLatest;
      if (body === 'fail') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(u.includes('himawari') ? { ...(body as object), colour: null } : body), { status: 200 });
    }
    if (u.includes('/airmass/latest')) {
      return new Response(JSON.stringify(airmassLatest), { status: 200 });
    }
    if (u.includes('/lightning/latest')) {
      return new Response(JSON.stringify(await lightningLatest), { status: 200 });
    }
    if (u.includes('/lightning/americas/latest')) {
      return new Response(JSON.stringify(await americasLatest), { status: 200 });
    }
    if (u.includes('/hd/mtg/')) return new Response(new Uint8Array(meteosatTilesDown ? 68 : 12186), { status: 200 });
    if (u.includes('/sat/')) return new Response(new Uint8Array(cloudTilesDown ? 68 : 20378), { status: 200 });
    if (u.includes('librewxr') && libreWxr === 'fail') return new Response('', { status: 503 });
    return new Response(JSON.stringify(u.includes('librewxr') ? libreWxr : RAINVIEWER), { status: 200 });
  }));
});

const hdSource = (m: FakeMapInstance, key: string) =>
  m.sources.get(`hd-meteosat-src-${key}`) as { tiles: string[]; bounds: number[] } | undefined;
const hdTargets = (m: FakeMapInstance) => visibleTargets(m, 'hd-meteosat-layer-', 0.3);
// Fotograma de radar que es veu (capa LibreWXR objectiu) → imatge HD que
// l'acompanya, la primera vegada que es veu cada fotograma.
const radarFrame = (m: FakeMapInstance) => {
  const id = visibleTargets(m, 'rad-layer-', 0.5)[0];
  return id ? Number(id.replace('rad-layer-', '')) : null;
};
async function observeFrames(m: FakeMapInstance, done: (seen: Map<number, string>) => boolean, timeoutMs = 20000) {
  const seen = new Map<number, string>();
  const start = Date.now();
  while (!done(seen) && Date.now() - start < timeoutMs) {
    await act(async () => { await sleep(20); });
    const frame = radarFrame(m);
    if (frame !== null && !seen.has(frame)) seen.set(frame, hdTargets(m).join('+'));
  }
  return seen;
}

describe('RadarMap', () => {
  it('l\'animació no fa una sincronització completa del mapa a cada tick', async () => {
    const map = await mountRadar();
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const terrain = map.counters.setTerrain, fog = map.counters.setFog;
    const targets: string[] = [];
    for (let i = 0; i < 3; i++) {
      await act(async () => { await sleep(650); });
      targets.push(visibleTargets(map, 'rad-layer-', 0.5).join('+'));
    }
    expect(map.counters.setTerrain - terrain).toBe(0);
    expect(map.counters.setFog - fog).toBe(0);
    // El camí lleuger continua movent l'objectiu: una sola capa LibreWXR visible per tick.
    expect(targets.every((t) => t !== '' && !t.includes('+'))).toBe(true);
    expect(new Set(targets).size).toBeGreaterThan(1);
    expect(map.errors).toEqual([]);
  }, 20000);

  it('després de perdre el context WebGL, el mapa nou recupera radar, IR global i HD', async () => {
    const map1 = await mountRadar();
    // Amb GOES, l'IR global hi és a sota.
    await hd('GOES');

    await act(async () => { map1.emit('webglcontextlost', { originalEvent: { preventDefault() {} } }); await sleep(20); });
    expect(maps()).toHaveLength(2);
    const map2 = maps()[1];
    map2.center = SEEN_FROM.GOES;
    await act(async () => { map2.emit('load'); await sleep(50); });

    expect(ids(map2, 'rad-layer-').length).toBeGreaterThan(0);
    expect(ids(map2, 'sat-layer-').length).toBeGreaterThan(0);
    expect(visibleTargets(map2, 'rad-layer-', 0.5)).toHaveLength(1);
    expect(visibleTargets(map2, 'sat-layer-', 0.3)).toHaveLength(1);
    expect(visibleTargets(map2, 'hd-goes-layer-', 0.3)).toHaveLength(1);
    expect(map2.errors).toEqual([]);
  }, 20000);

  describe('quan la gràfica no pot amb el mapa', () => {
    const noWebgl = (on: boolean) => { (globalThis as unknown as { __radarTestNoWebgl?: boolean }).__radarTestNoWebgl = on; };
    const lose = (map: FakeMapInstance) => act(async () => { map.emit('webglcontextlost', { originalEvent: { preventDefault() {} } }); await sleep(20); });
    afterEach(() => noWebgl(false));

    it("si el navegador ja no dona WebGL, ho diu al mapa sense tombar l'app, i es pot tornar a provar", async () => {
      const map1 = await mountRadar();
      noWebgl(true);
      await lose(map1);
      expect(maps()).toHaveLength(1);
      expect(screen.getByRole('alert').textContent).toContain(CA.errMapStopped);

      // Encara no (Chrome triga uns dos minuts a tornar-ne a donar): l'avís hi continua.
      await press('button', CA.btnRetryMap);
      expect(screen.getByRole('alert').textContent).toContain(CA.errMapStopped);

      noWebgl(false);
      await press('button', CA.btnRetryMap);
      expect(screen.queryByText(CA.errMapStopped)).toBeNull();
      const map2 = maps()[1];
      await act(async () => { map2.emit('load'); await sleep(50); });
      expect(visibleTargets(map2, 'rad-layer-', 0.5)).toHaveLength(1);
      expect(map2.errors).toEqual([]);
    }, 20000);

    it('si torna a caure de seguida, no el torna a crear sol; més tard, sí', async () => {
      const clock = vi.spyOn(Date, 'now');
      try {
        const map1 = await mountRadar();
        const t0 = Date.now();
        clock.mockReturnValue(t0);
        await lose(map1);
        expect(maps()).toHaveLength(2);
        // Al cap de dos minuts: una caiguda solta, el mapa torna sol.
        clock.mockReturnValue(t0 + 120_000);
        await lose(maps()[1]);
        expect(maps()).toHaveLength(3);
        expect(screen.queryByText(CA.errMapStopped)).toBeNull();
        // Als cinc segons: aturat.
        clock.mockReturnValue(t0 + 125_000);
        await lose(maps()[2]);
        expect(maps()).toHaveLength(3);
        expect(screen.getByRole('alert').textContent).toContain(CA.errMapStopped);
      } finally {
        clock.mockRestore();
      }
    }, 20000);
  });

  describe('mapa lleuger (utils/lightMap.ts)', () => {
    afterEach(() => Reflect.deleteProperty(navigator, 'deviceMemory'));

    it('amb 2 GB de memòria o menys, el mapa és pla i guarda menys tessel·les; amb més, el globus de sempre', async () => {
      const big = await mountRadar();
      expect(big.options?.projection).toEqual({ name: 'globe' });
      expect(big.options).not.toHaveProperty('maxTileCacheSize');
      cleanup();

      Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true });
      await mountRadar();
      const small = maps()[maps().length - 1];
      expect(small).not.toBe(big);
      expect(small.options?.projection).toEqual({ name: 'mercator' });
      expect(small.options?.maxTileCacheSize).toBeLessThan(10);
      expect(small.errors).toEqual([]);
    }, 20000);
  });

  it('els núvols en color allunyen el mapa fins a z5 si es mirava més a prop, i es queda al lloc; canviar de satèl·lit no el mou', async () => {
    const map = await mountRadar();
    map.flights.length = 0;

    map.zoom = 7;
    await hd('Meteosat');
    expect(map.flights).toEqual([{ zoom: 5, pitch: 0, speed: 1.4, essential: true }]);

    await press('radio', 'Cap');
    map.zoom = 4;
    map.flights.length = 0;
    await hd('Meteosat');
    expect(map.flights).toEqual([]);

    // L'usuari s'hi acosta i arrossega el mapa fins a Amèrica: el satèl·lit passa a GOES i la càmera es queda on és.
    map.zoom = 7;
    await lookFrom(map, 'GOES');
    expect(visibleTargets(map, 'hd-goes-layer-', 0.3)).toHaveLength(1);
    expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);
    expect(map.flights).toEqual([]);
    expect(map.errors).toEqual([]);
  });

  it('la càmera només es mou quan cal: els focs mai, la foto NASA només més enllà de z8, el relleu 3D sense saltar a z11,5', async () => {
    const map = await mountRadar();
    map.flights.length = 0;

    map.zoom = 7;
    await press('button', 'Focs');
    await press('button', 'Foto NASA');
    expect(map.flights).toEqual([]);
    // Sencera fins a z8 i esvaïda a z10 (abans, de z5,5 a z8).
    expect(layer(map, 'layer-nasa-real')?.paint['raster-opacity']).toEqual(['interpolate', ['linear'], ['zoom'], 8, 1, 10, 0]);

    await press('button', 'Foto NASA');
    map.zoom = 10;
    await press('button', 'Foto NASA');
    expect(map.flights).toEqual([{ zoom: 8, speed: 1.3, curve: 1.42, essential: true }]);

    map.flights.length = 0;
    map.zoom = 7;
    await press('button', 'Relleu 3D');
    expect(map.flights).toEqual([{ zoom: 8, pitch: 60, speed: 1.2, curve: 1.42, essential: true }]);
    await press('button', 'Relleu 3D');
    map.zoom = 12;
    map.flights.length = 0;
    await press('button', 'Relleu 3D');
    expect(map.flights).toEqual([{ zoom: 12, pitch: 60, speed: 1.2, curve: 1.42, essential: true }]);
  });

  it("les masses d'aire d'alçada s'allunyen fins a z5 si es mirava més a prop, i no es mouen de més lluny", async () => {
    const map = await mountRadar();
    expect(map.zoom).toBe(7);
    map.flights.length = 0;

    await pressAloft("Masses d'aire");
    expect(map.flights).toEqual([{ zoom: 5, pitch: 0, speed: 1.4, essential: true }]);

    await press('radio', 'Cap');
    map.zoom = 4;
    map.flights.length = 0;
    await pressAloft("Masses d'aire");
    expect(map.flights).toEqual([]);
  });

  it("la temperatura en alçada s'allunya: a 850 hPa fins a z5 i a 500 hPa fins a z4; en superfície no es mou", async () => {
    const map = await mountRadar();
    map.flights.length = 0;
    await press('radio', 'Temperatura');
    expect(map.flights).toEqual([]);

    await pressAloft(/850 hPa/);
    expect(map.flights).toEqual([{ zoom: 5, pitch: 0, speed: 1.4, essential: true }]);

    map.zoom = 5;
    map.flights.length = 0;
    await pressAloft(/500 hPa/);
    expect(map.flights).toEqual([{ zoom: 4, pitch: 0, speed: 1.4, essential: true }]);

    // De 500 a 850 hPa des de z4, ja es veu bé: no cal moure's.
    map.zoom = 4;
    map.flights.length = 0;
    await pressAloft(/850 hPa/);
    expect(map.flights).toEqual([]);
  });

  it('en obrir recupera les capes desades: els núvols en color amb el satèl·lit del lloc, a z5 sense volar, i el número al botó', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({
      base: 'dark', clouds: 'hd', precip: true, lightning: false, night: true, labels: true, nasaFires: false, nasaReal: false
    }));
    const map = await mountRadar();
    await act(async () => { await sleep(30); });

    // Neix a z5: a z7 la imatge HD (~3 km) es veuria ampliada i borrosa.
    expect(map.zoom).toBe(5);
    expect(layer(map, 'base-layer-dark')?.layout.visibility).toBe('visible');
    expect(layer(map, 'base-layer-sat_optic')?.layout.visibility).toBe('none');
    expect(layer(map, 'layer-labels')?.layout.visibility).toBe('visible');
    expect(screen.getByRole('radio', { name: COLOUR }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/^Satèl·lit Meteosat, cada 10 minuts/)).toBeTruthy();
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    expect(ids(map, 'ltg-layer-')).toEqual([]);
    expect(map.flights.filter((f) => 'zoom' in f || 'pitch' in f)).toEqual([]);
    // Pluja i núvols; la nit i els noms són de la pestanya Mapa.
    expect(screen.getByTestId('layers-active-count').textContent).toBe('2');
  });

  it('els canvis del menú es desen per a la propera vegada', async () => {
    await mountRadar();
    await press('radio', 'Relleu');
    await press('button', 'Llamps');
    await hd('GOES');
    expect(JSON.parse(window.localStorage.getItem('meteoai_radar_layers')!)).toMatchObject({ base: 'relief', lightning: false, clouds: 'hd' });
    expect(screen.getByTestId('layers-active-count').textContent).toBe('2');
  });

  it("els canvis fets al menú abans que el mapa carregui s'apliquen en carregar", async () => {
    const map = renderRadar();
    await press('radio', 'Fosc');
    await press('button', 'Noms');
    await press('button', 'Relleu 3D');
    await act(async () => { map.emit('load'); await sleep(30); });

    expect(layer(map, 'base-layer-dark')?.layout.visibility).toBe('visible');
    expect(layer(map, 'base-layer-sat_optic')?.layout.visibility).toBe('none');
    expect(layer(map, 'layer-labels')?.layout.visibility).toBe('visible');
    expect(map.lastTerrain).toEqual({ source: 'mapbox-dem', exaggeration: 1.5 });
  });

  it('si el context es perd abans que el primer mapa carregui, el mapa nou se sincronitza i mou la càmera', async () => {
    const map1 = renderRadar();
    await press('button', 'Relleu 3D');
    await hd('GOES');
    await act(async () => { map1.emit('webglcontextlost', { originalEvent: { preventDefault() {} } }); await sleep(20); });
    const map2 = maps()[1];
    // Una altra acció de càmera abans del 'load' del mapa nou.
    await press('radio', 'Cap');
    map2.zoom = 7;
    await hd('GOES');
    await act(async () => { map2.emit('load'); await sleep(50); });

    expect(map2.lastTerrain).toEqual({ source: 'mapbox-dem', exaggeration: 1.5 });
    expect(map2.flights).toContainEqual({ zoom: 5, pitch: 0, speed: 1.4, essential: true });
  });

  it("amb un satèl·lit HD actiu, les capes d'IR global creades durant l'animació neixen visibles (precàrrega)", async () => {
    const map = await mountRadar();
    await hd('GOES');
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const before = new Set(ids(map, 'sat-layer-').map((l) => l.id));
    const hidden = new Set<string>();
    for (let i = 0; i < 4; i++) {
      await act(async () => { await sleep(650); });
      ids(map, 'sat-layer-').filter((l) => l.layout.visibility !== 'visible').forEach((l) => hidden.add(l.id));
    }
    // Hi ha capes d'IR creades pel camí lleuger (no existien en prémer play)...
    expect(ids(map, 'sat-layer-').some((l) => !before.has(l.id))).toBe(true);
    // ...i cap no ha estat amagada en cap moment.
    expect([...hidden]).toEqual([]);
  }, 20000);

  it('al mapa de vent, un toc hi deixa el valor d\'aquell punt; un altre el mou i tocar l\'etiqueta el treu', async () => {
    windProbe.sampleAt.mockImplementation(async (lat: number) => ({
      kind: 'wind', kmh: lat > 41.45 ? 23.4 : 40, fromDeg: 315, gust: false, label: 'AROME', validSec: T0
    }));
    const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: false, setShowLayerMenu: () => {} };
    const { rerender } = render(<RadarMap {...props} view="wind" />);
    const map = maps()[maps().length - 1];
    await act(async () => { map.emit('load'); await sleep(20); });
    const tap = async (lng: number, lat: number) => {
      await act(async () => {
        map.emit('mousedown');
        map.emit('click', { lngLat: { lng, lat } });
        await sleep(10);
      });
    };

    await tap(2.2, 41.5);
    const label = screen.getByTestId('map-probe');
    expect(label.textContent).toContain('23 km/h');
    expect(label.textContent).toContain('AROME');
    expect(windProbe.sampleAt).toHaveBeenLastCalledWith(41.5, 2.2);
    // Un sol punt: un altre toc el mou.
    await tap(2.3, 41.4);
    expect(screen.getAllByTestId('map-probe')).toHaveLength(1);
    expect(screen.getByTestId('map-probe').textContent).toContain('40 km/h');
    // Sense dada en aquell punt (fora dels models), ho diu.
    windProbe.sampleAt.mockImplementation(async () => null);
    await tap(10, 50);
    expect(screen.getByTestId('map-probe').textContent).toBe(CA.probeNoData);
    // Encara no es pot llegir (la capa carrega): l'etiqueta surt igual, amb «Carregant…».
    windProbe.sampleAt.mockImplementation(async () => undefined);
    await tap(11, 50);
    expect(screen.getByTestId('map-probe').textContent).toBe(CA.probeLoading);
    expect(screen.getByTestId('map-probe')).toHaveAttribute('aria-busy', 'true');

    // Tocar l'etiqueta la treu (i no en deixa cap de nova).
    await act(async () => { fireEvent.click(screen.getByTestId('map-probe')); await sleep(10); });
    expect(screen.queryByTestId('map-probe')).toBeNull();

    // Amb el menú de capes obert, el toc només el tanca.
    rerender(<RadarMap {...props} showLayerMenu view="wind" />);
    await tap(2.2, 41.5);
    expect(screen.queryByTestId('map-probe')).toBeNull();

    // Tornar al radar (sense la capa de temperatura) no en deixa cap.
    rerender(<RadarMap {...props} view="wind" />);
    await tap(2.2, 41.5);
    expect(screen.getByTestId('map-probe')).toBeTruthy();
    rerender(<RadarMap {...props} view="radar" />);
    await act(async () => { await sleep(10); });
    expect(screen.queryByTestId('map-probe')).toBeNull();
    await tap(2.2, 41.5);
    expect(screen.queryByTestId('map-probe')).toBeNull();
    windProbe.sampleAt.mockReset();
  });

  it('la barra del vent diu, al lloc, el mateix que el mapa; mentre es llegeix una altra hora, no hi deixa la d\'abans', async () => {
    const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: false, setShowLayerMenu: () => {}, view: 'wind' as const };
    windProbe.sampleAt.mockImplementation(async () => ({ kind: 'wind', kmh: 11.2, fromDeg: 20, gust: false, label: 'AROME', validSec: T0 }));
    windProbe.readyAtSec = T0;
    try {
      const { rerender } = render(<RadarMap {...props} />);
      await act(async () => { maps()[maps().length - 1].emit('load'); await sleep(20); });
      expect(windProbe.sampleAt).toHaveBeenCalledWith(41.4, 2.17);
      expect(screen.getByTestId('wind-timeline')).toHaveTextContent('11 km/h');
      windProbe.readyAtSec = null;
      rerender(<RadarMap {...props} />);
      expect(screen.getByTestId('wind-timeline')).not.toHaveTextContent('km/h');
    } finally {
      windProbe.readyAtSec = null;
      windProbe.sampleAt.mockReset();
    }
  });

  // L'usuari, 22-12-2026: «si mous el mapa i fas anar l'animació sempre et posa les dades de on has consultat primer».
  it('en moure el mapa, la barra del radar llegeix la pluja del centre, i en tornar-hi la del lloc consultat', async () => {
    // Plou (35 dBZ: el gris 67 de la tessel·la de valors) només a la tessel·la 7/64/47, la de Barcelona; a la d'Eivissa, no.
    tilePixels.read = (url) => (url.includes('/512/7/64/47/') ? [67, 67, 67, 255] : [0, 0, 0, 0]);
    try {
      const map = await mountRadar();
      const value = () => screen.getByRole('slider', { name: CA.radarTimeline }).getAttribute('aria-valuetext');
      await act(async () => { await sleep(350); });
      expect(value()).toMatch(/al lloc, uns 5,6 mm\/h$/);
      const move = async (lng: number, lat: number) => {
        map.center = { lng, lat };
        await act(async () => { map.emit('moveend'); await sleep(400); });
      };
      await move(1.43, 38.91);
      expect(value()).toMatch(/al centre del mapa, Sec$/);
      // Reproduint, segueix sent el centre.
      await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(700); });
      expect(value()).toMatch(/al centre del mapa, Sec$/);
      await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPause)); });
      await move(2.17, 41.4);
      expect(value()).toMatch(/al lloc, uns [\d,]+ mm\/h$/);
    } finally {
      tilePixels.read = null;
    }
  }, 20000);

  it('totes les hores del mapa són les del lloc consultat', async () => {
    const chicago = placeZone('America/Chicago', -18000), utc = placeZone('UTC', 0);
    const props = { lat: 34.73, lon: -92.23, windOpenedAtSec: T0, showLayerMenu: false, setShowLayerMenu: () => {} };
    const { rerender } = render(<RadarMap {...props} view="radar" zone={chicago} />);
    await act(async () => { maps()[maps().length - 1].emit('load'); await sleep(50); });
    const radarHour = () => screen.getByRole('slider', { name: CA.radarTimeline }).getAttribute('aria-valuetext')?.slice(0, 5) ?? '';
    const [hour, minute] = radarHour().split(':').map(Number);
    rerender(<RadarMap {...props} view="radar" zone={utc} />);
    // L'octubre, a Little Rock són 5 h menys que a UTC.
    expect(radarHour()).toBe(`${String((hour + 5) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
    // El vent s'obre a les 20:10 UTC: les 15:10 d'allà, i a Tòquio les 05:10 de l'endemà, que hi és «avui».
    for (const [zone, time] of [[utc, '20:10'], [chicago, '15:10'], [placeZone('Asia/Tokyo', 32400), '05:10']] as const) {
      rerender(<RadarMap {...props} view="wind" zone={zone} />);
      expect(screen.getByTestId('wind-timeline')).toHaveTextContent(`${time}${CA.today}`);
    }
  });

  it('en moure el mapa de vent, la barra diu el vent del centre; no el demana fins que s\'atura', async () => {
    windProbe.sampleAt.mockImplementation(async (lat: number) => ({
      kind: 'wind', kmh: lat > 40 ? 11 : 27, fromDeg: 20, gust: false, label: 'AROME', validSec: T0
    }));
    windProbe.readyAtSec = T0;
    try {
      render(<RadarMap lat={41.4} lon={2.17} windOpenedAtSec={0} showLayerMenu={false} setShowLayerMenu={() => {}} view="wind" />);
      const map = maps()[maps().length - 1];
      await act(async () => { map.emit('load'); await sleep(350); });
      expect(screen.getByTestId('wind-timeline')).toHaveTextContent('11 km/h');
      windProbe.sampleAt.mockClear();
      map.center = { lng: 1.9, lat: 40.2 };
      await act(async () => { map.emit('moveend'); await sleep(50); map.emit('movestart'); await sleep(350); });
      expect(windProbe.sampleAt).not.toHaveBeenCalled();
      map.center = { lng: 1.43, lat: 38.91 };
      await act(async () => { map.emit('moveend'); await sleep(400); });
      expect(windProbe.sampleAt).toHaveBeenCalledTimes(1);
      expect(windProbe.sampleAt).toHaveBeenCalledWith(38.91, 1.43);
      expect(screen.getByTestId('wind-timeline')).toHaveTextContent('27 km/h');
    } finally {
      windProbe.readyAtSec = null;
      windProbe.sampleAt.mockReset();
    }
  });

  it('al mapa de vent, si la càrrega dura, a dalt diu «Carregant el vent…» (o les ratxes) fins que ja es veu', async () => {
    const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: false, setShowLayerMenu: () => {} };
    windProbe.state = 'loading';
    try {
      const { rerender } = render(<RadarMap {...props} view="wind" />);
      const map = maps()[maps().length - 1];
      await act(async () => { map.emit('load'); await sleep(20); });
      // Una càrrega curta no el fa sortir.
      expect(screen.queryByTestId('map-loading')).toBeNull();
      await act(async () => { await sleep(700); });
      // Amb l'hora que es llegeix a sota («Avui · 01:00»).
      expect(screen.getByTestId('map-loading').textContent).toContain(CA.mapLoadingWind);
      expect(screen.getByTestId('map-loading').textContent).toContain(`${CA.today} · `);

      windProbe.state = 'ready';
      rerender(<RadarMap {...props} view="wind" />);
      expect(screen.queryByTestId('map-loading')).toBeNull();

      // Amb les ratxes, ho diu de les ratxes; amb el jet, del jet.
      windProbe.state = 'loading';
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.windModeGusts })); await sleep(700); });
      expect(screen.getByTestId('map-loading').textContent).toContain(CA.mapLoadingGusts);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.windModeJet })); await sleep(700); });
      expect(screen.getByTestId('map-loading').textContent).toContain(CA.mapLoadingJet);
    } finally {
      windProbe.state = 'off';
      localStorage.removeItem('meteoai_wind_colors');
    }
  });

  it("el jet s'allunya fins a z3 en triar-lo, es desa, i el mapa de vent s'hi obre directament", async () => {
    const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: false, setShowLayerMenu: () => {} };
    try {
      const { unmount } = render(<RadarMap {...props} view="wind" />);
      const map = maps()[maps().length - 1];
      expect(map.zoom).toBe(7);
      await act(async () => { map.emit('load'); await sleep(30); });
      map.flights.length = 0;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.windModeJet })); await sleep(20); });
      // D'un salt: el vol de z7 a z3 encallava les màquines lentes.
      expect(map.jumps).toEqual([{ zoom: 3, pitch: 0 }]);
      expect(map.flights).toEqual([]);
      expect(localStorage.getItem('meteoai_wind_colors')).toBe('jet');

      // Ja lluny, tornar al vent i al jet no mou la càmera.
      map.zoom = 3;
      map.jumps.length = 0;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.windModeWind })); await sleep(20); });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.windModeJet })); await sleep(20); });
      expect([...map.jumps, ...map.flights]).toEqual([]);
      unmount();

      // Amb el jet desat, el mapa de vent s'obre a z3 i no cal cap vol; el radar, al seu zoom de sempre.
      render(<RadarMap {...props} view="wind" />);
      const reopened = maps()[maps().length - 1];
      expect(reopened.zoom).toBe(3);
      await act(async () => { reopened.emit('load'); await sleep(30); });
      // (Només el vol que centra el lloc, sense zoom, com en obrir qualsevol mapa.)
      expect([...reopened.jumps, ...reopened.flights.filter((f) => 'zoom' in f)]).toEqual([]);
    } finally {
      localStorage.removeItem('meteoai_wind_colors');
    }
  });

  it('després de passar per la pestanya de vent, un sol clic a Play torna a reproduir', async () => {
    const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: true, setShowLayerMenu: () => {} };
    const { rerender } = render(<RadarMap {...props} view="radar" />);
    const map = maps()[maps().length - 1];
    await act(async () => { map.emit('load'); await sleep(30); });
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    expect(screen.getByLabelText(CA.btnPause)).toBeTruthy();

    // Radar → vent: l'animació es pausa i els controls del radar deixen lloc a la barra de previsió.
    rerender(<RadarMap {...props} view="wind" />);
    await act(async () => { await sleep(20); });
    expect(screen.queryByTestId('radar-scrubber')).toBeNull();
    expect(screen.getByTestId('wind-timeline')).toBeTruthy();
    expect(screen.queryByLabelText(CA.btnPause)).toBeNull();
    // El menú de capes ho sap: és el del vent, només amb el que s'hi veu (sense la pluja).
    const menu = screen.getByRole('dialog', { name: CA.windLayersTitle });
    expect(within(menu).getByRole('button', { name: CA.layerIsobarsShort })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: CA.layerRain })).toBeNull();
    // Vent o ratxes: es tria aquí i es recorda.
    fireEvent.click(screen.getByRole('button', { name: CA.windModeGusts }));
    expect(screen.getByRole('button', { name: CA.windModeGusts })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('meteoai_wind_colors')).toBe('gusts');

    // Vent → radar: en pausa, i un sol clic ha de tornar a reproduir.
    rerender(<RadarMap {...props} view="radar" />);
    expect(screen.queryByTestId('wind-mode')).toBeNull();
    localStorage.removeItem('meteoai_wind_colors');
    await act(async () => { await sleep(20); });
    expect(screen.getByLabelText(CA.btnPlay)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    expect(screen.getByLabelText(CA.btnPause)).toBeTruthy();
    const targets = new Set<string>();
    for (let i = 0; i < 2; i++) {
      await act(async () => { await sleep(650); });
      targets.add(visibleTargets(map, 'rad-layer-', 0.5).join('+'));
    }
    expect(targets.size).toBeGreaterThan(1);
    expect(map.errors).toEqual([]);
  }, 20000);

  it('Meteosat HD és MTG amb una franja de 10 min per fotograma, alineada amb /hd/meteosat/latest', async () => {
    const map = await mountRadar();
    await hd('Meteosat');

    // El fotograma actual (el més nou) és posterior a l'última imatge: la fa servir.
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    expect(hdSource(map, `mtg-${MTG_LATEST}`)?.tiles).toEqual([`https://sat.meteotoniai.com/hd/mtg/v1/${MTG_LATEST}/{z}/{x}/{y}.png`]);
    expect(hdSource(map, `mtg-${MTG_LATEST}`)?.bounds).toEqual([-40, -60, 60, 72]);
    const paint = layer(map, `hd-meteosat-layer-mtg-${MTG_LATEST}`)!.paint;
    expect([paint['raster-saturation'], paint['raster-contrast'], paint['raster-brightness-min']]).toEqual([-1, 0.47, 0.16]);

    // Reproducció: cada fotograma de radar té la seva imatge (LibreWXR en té una cada 20 min).
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const seen = [hdTargets(map).join('+')];
    for (let i = 0; i < 3; i++) {
      await act(async () => { await sleep(650); });
      seen.push(hdTargets(map).join('+'));
    }
    expect(seen[0]).toBe(`hd-meteosat-layer-mtg-${T0}`);
    expect(new Set(seen).size).toBe(4);
    seen.forEach((id) => expect(id).toMatch(/^hd-meteosat-layer-mtg-\d+$/));
    expect(map.errors).toEqual([]);
  }, 20000);

  // Els tres tests següents no compten el temps: a cada mostra llegeixen
  // quin fotograma de radar es veu i quina imatge HD l'acompanya (totes dues
  // es fixen a la mateixa crida), així que no fallen amb la màquina carregada.
  it("reproduint, si la imatge HD nova encara no ha arribat es manté l'anterior (mai buida)", async () => {
    const map = await mountRadar();
    await hd('Meteosat');
    // La franja del fotograma 1 triga a arribar (tessel·la freda d'EUMETSAT).
    map.loading.add(`mtg-${T0 + 600}`);
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });

    let seen = await observeFrames(map, (f) => f.has(T0 + 600));
    // Fotograma 1: es continua veient la del fotograma 0, i la que espera no s'ha expulsat.
    expect(seen.get(T0 + 600)).toBe(`hd-meteosat-layer-mtg-${T0}`);
    expect(layer(map, `hd-meteosat-layer-mtg-${T0 + 600}`)).toBeTruthy();

    map.loading.clear();
    seen = await observeFrames(map, (f) => f.has(T0 + 1200));
    // Ja ha arribat: el fotograma 2 porta la seva.
    expect(seen.get(T0 + 1200)).toBe(`hd-meteosat-layer-mtg-${T0 + 1200}`);
    expect(map.errors).toEqual([]);
  }, 30000);

  it('si la imatge que es veia tampoc no és a punt (mapa mogut), es mostra la carregada més propera', async () => {
    const map = await mountRadar();
    await hd('Meteosat');
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${T0}`]);
    // Com després de moure el mapa: la que es veu i la del fotograma 1 encara
    // carreguen; la precarregada del fotograma 2 ja és a punt.
    map.loading.add(`mtg-${T0}`);
    map.loading.add(`mtg-${T0 + 600}`);
    const seen = await observeFrames(map, (f) => f.has(T0 + 600));
    expect(seen.get(T0 + 600)).toBe(`hd-meteosat-layer-mtg-${T0 + 1200}`);
  }, 30000);

  it("si la imatge nova no arriba, la substituta no és mai a més d'1 h del fotograma", async () => {
    const map = await mountRadar();
    await hd('Meteosat');
    for (let i = 1; i <= 11; i++) map.loading.add(`mtg-${T0 + i * 600}`);
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });

    const seen = await observeFrames(map, (f) => f.has(T0 + 9 * 600));
    // Fotogrames 1-6 (fins a 60 min): la del fotograma 0. Del 7 (70 min) en
    // endavant: la del fotograma, encara que no hagi arribat, i no hi torna
    // (del 8 en endavant és l'última publicada, MTG_LATEST).
    for (let i = 1; i <= 9; i++) {
      const shown = seen.get(T0 + i * 600);
      if (shown === undefined) continue; // fotograma saltat per la càrrega de la màquina
      expect(shown).toBe(`hd-meteosat-layer-mtg-${i <= 6 ? T0 : Math.min(T0 + i * 600, MTG_LATEST)}`);
    }
    expect([...seen.keys()].filter((t) => t > T0 && t <= T0 + 9 * 600).length).toBeGreaterThanOrEqual(6);
  }, 30000);

  it('sense /hd/meteosat/latest, Meteosat HD fa servir MTG amb una hora calculada', async () => {
    hdLatest = 'fail';
    const map = await mountRadar();
    await hd('Meteosat');
    // Fotogrames de fa més de 30 min: la seva pròpia franja.
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtgColour-${T0 + 11 * 600}`]);
    expect(hdSource(map, `mtgColour-${T0 + 11 * 600}`)?.tiles[0]).toContain('/hd/mtg/geocolour/v1/');
    // En infraroig, sense saber-ne l'hora, l'IR global (useCloudSatellite).
    await press('radio', IR);
    expect(hdTargets(map)).toEqual([]);
    expect(visibleTargets(map, 'sat-layer-', 0.3)).toHaveLength(1);
  });

  it('si el worker passa a MSG, la capa fa servir la ruta, els límits i la pintura de MSG', async () => {
    const msgLatest = T0 + 4800; // múltiple de 15 min
    hdLatest = { layer: 'msg', latest: msgLatest, cadence: 900, source: 'caps' };
    const map = await mountRadar();
    await hd('Meteosat');

    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-msg-${msgLatest}`]);
    expect(hdSource(map, `msg-${msgLatest}`)?.tiles).toEqual([`https://sat.meteotoniai.com/hd/meteosat/${msgLatest}/{z}/{x}/{y}.png`]);
    expect(hdSource(map, `msg-${msgLatest}`)?.bounds).toEqual([-40, -60, 60, 66.4]);
    const paint = layer(map, `hd-meteosat-layer-msg-${msgLatest}`)!.paint;
    expect([paint['raster-contrast'], paint['raster-brightness-min']]).toEqual([0.3, 0]);
  });

  it('Meteosat HD funciona encara que LibreWXR no doni frames de satèl·lit', async () => {
    libreWxr = { ...LIBREWXR, satellite: { infrared: [] } };
    const map = await mountRadar();
    // useRadarData desa les dades 5 min a nivell de mòdul.
    await refreshRadar();
    await hd('Meteosat');
    expect(ids(map, 'sat-layer-')).toEqual([]);
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
  });

  it('mentre /hd/meteosat/latest no respon no es baixa cap tessel·la Meteosat HD', async () => {
    let respond: (v: unknown) => void = () => {};
    hdLatest = new Promise((r) => { respond = r; });
    const map = await mountRadar();
    await hd('Meteosat');
    expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);

    await act(async () => { respond({ layer: 'mtg', latest: MTG_LATEST, cadence: 600, source: 'caps' }); await sleep(30); });
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    expect(map.errors).toEqual([]);
  });

  it('llamps: les dues franges de 5 min de cada fotograma, entre el radar i les etiquetes', async () => {
    const map = await mountRadar();
    const ltg = () => visibleTargets(map, 'ltg-layer-', 0.5).filter(isMtgLightning);

    // Fotograma actual (el més nou): les seves dues franges passen de l'última
    // publicada, així que en queda una sola.
    expect(ltg()).toEqual([`ltg-layer-${LIGHTNING_LATEST}`]);
    expect(map.sources.get(`ltg-src-${LIGHTNING_LATEST}`)).toMatchObject({
      tiles: [`https://sat.meteotoniai.com/lightning/v1/${LIGHTNING_LATEST}/{z}/{x}/{y}.png`],
      bounds: [-60, -60, 60, 72]
    });
    const order = map.layers.map((l) => l.id);
    const at = (id: string) => order.indexOf(id);
    const lastRadar = Math.max(...order.filter((id) => id.startsWith('rad-')).map(at));
    expect(at('z-index-lightning')).toBeGreaterThan(lastRadar);
    expect(at(`ltg-layer-${LIGHTNING_LATEST}`)).toBeGreaterThan(at('z-index-lightning'));
    expect(at(`ltg-layer-${LIGHTNING_LATEST}`)).toBeLessThan(at('layer-labels'));

    // Reproduint: el fotograma T es veu amb les franges T − 5 i T, i cada franja surt en un sol fotograma.
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const seen = new Map<number, string>();
    const start = Date.now();
    while (seen.size < 4 && Date.now() - start < 20000) {
      await act(async () => { await sleep(20); });
      const frame = radarFrame(map);
      if (frame !== null && !seen.has(frame)) seen.set(frame, ltg().sort().join('+'));
    }
    for (const [frame, shown] of seen) {
      if (frame > LIGHTNING_LATEST) continue;
      expect(shown).toBe(`ltg-layer-${frame - 300}+ltg-layer-${frame}`);
    }
    // Precàrrega acotada: el fotograma actual i els 2 següents × (2 franges de MTG + 1 d'Amèrica).
    expect(ids(map, 'ltg-layer-').length).toBeLessThanOrEqual(9);
    expect(map.errors).toEqual([]);
  }, 30000);

  it('llamps d\'Amèrica: la finestra de 15 min que conté cada fotograma, amb la seva ruta, zona i paleta', async () => {
    const map = await mountRadar();
    const am = () => visibleTargets(map, 'ltg-layer-am-', 0.5);

    // Fotograma actual (el més nou): passa de la finestra més nova publicada.
    expect(am()).toEqual([`ltg-layer-am-${AMERICAS_LATEST}`]);
    expect(map.sources.get(`ltg-src-am-${AMERICAS_LATEST}`)).toMatchObject({
      tiles: [`https://sat.meteotoniai.com/lightning/americas/v1/${AMERICAS_LATEST}/{z}/{x}/{y}.png`],
      bounds: [-180, -25, -60, 75],
      maxzoom: 7
    });
    const paint = layer(map, `ltg-layer-am-${AMERICAS_LATEST}`)!.paint;
    expect(paint['raster-color-mix']).toEqual([-0.93, -0.29, -0.34, 1.5]);
    expect(paint['raster-resampling']).toBe('nearest');
    const order = map.layers.map((l) => l.id);
    expect(order.indexOf(`ltg-layer-am-${AMERICAS_LATEST}`)).toBeGreaterThan(order.indexOf('z-index-lightning'));
    expect(order.indexOf(`ltg-layer-am-${AMERICAS_LATEST}`)).toBeLessThan(order.indexOf('layer-labels'));

    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const seen = new Map<number, string>();
    const start = Date.now();
    while (seen.size < 5 && Date.now() - start < 20000) {
      await act(async () => { await sleep(20); });
      const frame = radarFrame(map);
      if (frame !== null && !seen.has(frame)) seen.set(frame, am().join('+'));
    }
    expect(seen.size).toBeGreaterThan(2);
    for (const [frame, shown] of seen) {
      expect(shown).toBe(`ltg-layer-am-${Math.min(Math.ceil(frame / 900) * 900, AMERICAS_LATEST)}`);
    }
    expect(map.errors).toEqual([]);
  }, 30000);

  it("les tessel·les de radar del mapa van sense l'opció de neu (els colors només diuen la intensitat)", async () => {
    const map = await mountRadar();
    const radar = [...map.sources.entries()].filter(([id]) => id.startsWith('rad-src-'));
    expect(radar.length).toBeGreaterThan(0);
    radar.forEach(([, src]) => expect((src as { tiles: string[] }).tiles[0]).toMatch(/\/6\/1_0\.png$/));
  });

  // 2026-11-12, "l'animació es veu sobreposada": RainViewer anava per sobre de
  // LibreWXR amb una altra paleta (ja no fa cas de l'esquema de colors) i unes
  // altres zones de pluja. Ara el mapa en dibuixa una sola font.
  it('el radar és una sola font: LibreWXR; RainViewer sol si LibreWXR cau, i sense restes en tornar', async () => {
    const map = await mountRadar();
    const tiles = () => [...map.sources.entries()]
      .filter(([id]) => id.startsWith('rad-'))
      .map(([, src]) => src as { tiles: string[]; maxzoom: number });
    const refresh = refreshRadar;

    expect(tiles().length).toBeGreaterThan(0);
    expect(tiles().every((s) => s.tiles[0].startsWith('https://api.librewxr.net/') && s.maxzoom === 8)).toBe(true);
    expect(visibleTargets(map, 'rad-', 0.5)).toHaveLength(1);

    libreWxr = 'fail';
    await refresh();
    expect(tiles().length).toBeGreaterThan(0);
    // Mateixes hores que LibreWXR: sense netejar en canviar de proveïdor, es quedarien les capes de LibreWXR.
    expect(tiles().every((s) => s.tiles[0].startsWith('https://tilecache.rainviewer.com/v2/radar/rv') && s.maxzoom === 7)).toBe(true);
    expect(visibleTargets(map, 'rad-', 0.5)).toHaveLength(1);
    expect(ids(map, 'sat-layer-')).toEqual([]);

    libreWxr = LIBREWXR;
    await refresh();
    expect(tiles().every((s) => s.tiles[0].startsWith('https://api.librewxr.net/'))).toBe(true);
    expect(visibleTargets(map, 'rad-', 0.5)).toHaveLength(1);
    expect(map.errors).toEqual([]);
  });

  it('LibreWXR encallat al lloc: el radar és RainViewer sol i la llegenda en porta els colors', async () => {
    // Mesurat a Barcelona el 12-11: LibreWXR canvia el 26 % en 2 h i RainViewer el 97 %.
    frameChange.byHost = {
      'https://api.librewxr.net': { changed: 24624, wet: 96036 },
      'https://tilecache.rainviewer.com': { changed: 132545, wet: 136315 }
    };
    // Una línia temporal que cap altra prova ha fet servir: la comprovació es desa per lloc i hores.
    libreWxr = { ...LIBREWXR, radar: { past: LIBREWXR.radar.past.slice(1), nowcast: [] } };
    const map = renderRadar();
    await act(async () => { map.emit('load'); await sleep(30); });
    await refreshRadar();

    const radar = [...map.sources.entries()].filter(([id]) => id.startsWith('rad-')).map(([, s]) => (s as { tiles: string[] }).tiles[0]);
    expect(radar.length).toBeGreaterThan(0);
    expect(radar.every((u) => u.startsWith('https://tilecache.rainviewer.com/'))).toBe(true);
    expect(visibleTargets(map, 'rad-', 0.5)).toHaveLength(1);

    await press('button', 'Llegenda');
    const steps = [...within(screen.getByTestId('radar-legend')).getAllByText('', { selector: 'span[style]' })]
      .map((s) => (s as HTMLElement).style.background);
    expect(steps).toContain('rgb(206, 192, 135)'); // la plugim beix de RainViewer
    expect(steps).not.toContain('rgb(0, 255, 0)'); // el verd de la paleta NEXRAD
    expect(map.errors).toEqual([]);
  });

  describe('la projecció', () => {
    // L'última imatge és de fa 2 minuts i LibreWXR hi afegeix 30 minuts de projecció.
    const live = (endSec: number, nowcast: number, past = 12): typeof LIBREWXR => ({
      ...LIBREWXR,
      radar: {
        past: Array.from({ length: past }, (_, i) => endSec - (past - 1 - i) * 600).map((time) => ({ time, path: `/v2/radar/${time}` })),
        nowcast: Array.from({ length: nowcast }, (_, i) => endSec + (i + 1) * 600).map((time) => ({ time, path: `/v2/radar/${time}` }))
      } as typeof LIBREWXR.radar
    });
    const lastImage = () => Math.floor(Date.now() / 1000) - 120;
    const tileOf = (m: FakeMapInstance, id: string) => (m.sources.get(id) as { tiles: string[] } | undefined)?.tiles[0];
    const slider = () => screen.getByRole('slider', { name: CA.radarTimeline });
    const seek = async (index: number) => { await act(async () => { fireEvent.change(slider(), { target: { value: String(index) } }); await sleep(20); }); };
    const mountLive = async (nowcast = 3) => {
      // Cap dada desada d'una altra prova.
      clockAheadMs += 20 * 60_000;
      const end = lastImage();
      libreWxr = live(end, nowcast);
      const map = await mountRadar();
      return { map, end };
    };
    afterEach(async () => {
      libreWxr = LIBREWXR;
      clockAheadMs += 20 * 60_000;
    });

    it('s\'obre a la imatge d\'ara, no al final de la projecció', async () => {
      const { map, end } = await mountLive();
      expect(slider()).toHaveAttribute('max', '14');
      expect(slider()).toHaveValue('11');
      expect(radarFrame(map)).toBe(end);
      expect(screen.queryByTestId('radar-projection')).toBeNull();
      expect(map.errors).toEqual([]);
    });

    it('en una hora projectada ho diu, i a sota hi deixa la pluja d\'ara en gris', async () => {
      const { map, end } = await mountLive();
      await seek(13);
      expect(screen.getByTestId('radar-projection')).toHaveTextContent('PROJECCIÓ +20 MIN');
      expect(radarFrame(map)).toBe(end + 1200);
      // La projecció, amb una adreça pròpia: LibreWXR serveix la imatge mesurada d'aquella hora a la mateixa.
      expect(tileOf(map, `rad-src-${end + 1200}`)).toMatch(new RegExp(`/${end + 1200}/.*\\.png\\?p=${end}$`));
      const grey = layer(map, 'rad-now-layer')!;
      expect(tileOf(map, 'rad-now-src')).toContain(`/v2/radar/${end}/`);
      expect(tileOf(map, 'rad-now-src')).not.toContain('?p=');
      expect(grey.paint['raster-saturation']).toBe(-1);
      expect(opacityAtZoom3(grey)).toBeGreaterThan(0.2);
      const order = map.layers.map((l) => l.id);
      expect(order.indexOf('rad-now-layer')).toBeLessThan(order.indexOf(`rad-layer-${end + 1200}`));

      // Tornar a ara: el gris s'amaga i l'avís desapareix.
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: CA.timeBarBackToNow })); await sleep(20); });
      expect(slider()).toHaveValue('11');
      expect(opacityAtZoom3(layer(map, 'rad-now-layer')!)).toBeLessThan(0.01);
      expect(screen.queryByTestId('radar-projection')).toBeNull();
      expect(map.errors).toEqual([]);
    });

    it('sense la capa de pluja, tampoc la grisa', async () => {
      const { map } = await mountLive();
      await seek(13);
      await press('button', /^Pluja/);
      expect(layer(map, 'rad-now-layer')).toBeUndefined();
      expect(screen.getByTestId('radar-projection')).not.toHaveTextContent(CA.radarProjectionGrey);
      await press('button', /^Pluja/);
      expect(layer(map, 'rad-now-layer')).toBeDefined();
      expect(map.errors).toEqual([]);
    });

    it('les imatges noves entren soles: qui mira ara passa a la nova, i la projectada d\'aquella hora es canvia per la mesurada', async () => {
      const { map, end } = await mountLive();
      await seek(12);
      expect(tileOf(map, `rad-src-${end + 600}`)).toContain(`?p=${end}`);
      await seek(11);
      libreWxr = live(end + 600, 3);
      await refreshRadar(11 * 60_000);
      expect(radarFrame(map)).toBe(end + 600);
      expect(slider()).toHaveValue('11');
      expect(tileOf(map, `rad-src-${end + 600}`)).toMatch(/\.png$/);
      expect(map.errors).toEqual([]);
    });

    it('qui mira una altra hora s\'hi queda quan entra la imatge nova', async () => {
      const { map, end } = await mountLive();
      await seek(6);
      libreWxr = live(end + 600, 3);
      await refreshRadar(11 * 60_000);
      expect(radarFrame(map)).toBe(end - 5 * 600);
      expect(slider()).toHaveValue('5');
    });

    it('si LibreWXR falla un moment i la seva imatge encara és d\'ara, el mapa no salta a RainViewer', async () => {
      const { map, end } = await mountLive();
      libreWxr = 'fail';
      await refreshRadar(11 * 60_000);
      expect(tileOf(map, `rad-src-${end}`)).toContain('api.librewxr.net');
      expect([...map.sources.values()].some((src) => JSON.stringify(src).includes('rainviewer'))).toBe(false);
      expect(screen.queryByText(CA.errRadarDown)).toBeNull();
    });

    it('amb l\'última imatge de fa més d\'un quart, no hi ha projecció ni «ara»', async () => {
      clockAheadMs += 20 * 60_000;
      libreWxr = live(lastImage() - 20 * 60, 3);
      await mountRadar();
      expect(slider()).toHaveAttribute('max', '11');
      expect(slider().getAttribute('aria-valuetext')).toMatch(/fa 22 min/);
    });

    it('reproduint des d\'ara, comença pel principi i arriba a la projecció', async () => {
      clockAheadMs += 20 * 60_000;
      const end = lastImage();
      libreWxr = live(end, 1, 2);
      const map = await mountRadar();
      await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
      expect(radarFrame(map)).toBe(end - 600);
      const seen = await observeFrames(map, (m) => m.size === 3);
      expect([...seen.keys()]).toEqual([end - 600, end, end + 600]);
      expect(screen.getByTestId('radar-projection')).toHaveTextContent('+10');
      expect(map.errors).toEqual([]);
    }, 20000);
  });

  describe("d'on surten els «Núvols»", () => {
    const refresh = refreshRadar;
    const saved = () => JSON.parse(window.localStorage.getItem('meteoai_radar_layers')!);
    const cameraMoves = (m: FakeMapInstance) => m.flights.filter((f) => 'zoom' in f || 'pitch' in f);
    const askedTiles = (part: string) => vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u)).filter((u) => u.includes(part));
    const METEOSAT = [`hd-meteosat-layer-mtg-${MTG_LATEST}`];
    const GOES = [`hd-goes-layer-gibs-${GIBS_IR_LATEST}`];
    const goesTargets = (m: FakeMapInstance) => visibleTargets(m, 'hd-goes-layer-', 0.3);
    const NEW_YORK = { lng: -74, lat: 40.7 };
    const BARCELONA = { lng: 2.17, lat: 41.4 };
    const lookAt = async (m: FakeMapInstance, center: { lng: number; lat: number }, zoom = 7) => {
      m.center = center;
      m.zoom = zoom;
      await act(async () => { m.emit('moveend'); await sleep(40); });
    };
    const expectGlobal = (m: FakeMapInstance) => {
      expect(visibleTargets(m, 'sat-layer-', 0.3)).toHaveLength(1);
      expect(ids(m, 'hd-')).toEqual([]);
    };
    const expectMeteosat = (m: FakeMapInstance) => {
      expect(hdTargets(m)).toEqual(METEOSAT);
      expect(ids(m, 'sat-layer-')).toEqual([]);
    };
    // useRadarData desa les dades 5 min a nivell de mòdul: cada prova comença i acaba amb les de LibreWXR.
    const mountHealthy = async () => {
      const map = await mountRadar();
      await refresh();
      return map;
    };
    afterEach(async () => {
      libreWxr = LIBREWXR;
      cloudTilesDown = false;
      await refresh();
    });

    it("a Europa, de Meteosat, sense l'IR global a sota, ni moure la càmera, ni canviar l'elecció", async () => {
      const map = await mountHealthy();
      expectMeteosat(map);
      expect(map.zoom).toBe(7);
      expect(cameraMoves(map)).toEqual([]);
      expect(askedTiles('/sat/')).toEqual([]);
      expect(screen.getByRole('radio', { name: 'Núvols' }).getAttribute('aria-checked')).toBe('true');
      expect(saved()).toMatchObject({ clouds: 'global' });
      // Més enllà del nivell 6 no hi ha més detall: Mapbox l'amplia sense demanar res.
      expect(hdSource(map, `mtg-${MTG_LATEST}`)).toMatchObject({ maxzoom: 6 });

      // Tocar una altra capa no el treu.
      await press('button', 'Llamps');
      expectMeteosat(map);
      expect(map.errors).toEqual([]);
    });

    it("en moure el mapa a Amèrica, o en allunyar-lo fins a veure el món, de l'IR global; en tornar, de Meteosat", async () => {
      const map = await mountHealthy();
      await lookAt(map, NEW_YORK);
      expectGlobal(map);
      await lookAt(map, BARCELONA);
      expectMeteosat(map);
      await lookAt(map, BARCELONA, 2);
      expectGlobal(map);
      await lookAt(map, BARCELONA, 5);
      expectMeteosat(map);
      expect(cameraMoves(map)).toEqual([]);
      expect(map.errors).toEqual([]);
    });

    it("en obrir el radar d'un lloc d'Amèrica no es demana res de Meteosat", async () => {
      render(<RadarMap {...{ lat: 40.7, lon: -74 }} view="radar" windOpenedAtSec={0} showLayerMenu={true} setShowLayerMenu={() => {}} />);
      const map = maps()[maps().length - 1];
      map.center = NEW_YORK;
      await act(async () => { map.emit('load'); await sleep(30); });
      await refresh();
      expectGlobal(map);
      expect(askedTiles('/hd/')).toEqual([]);
    });

    it("si Meteosat no respon, l'IR global", async () => {
      hdLatest = 'fail';
      const map = await mountHealthy();
      expectGlobal(map);
      expect(cameraMoves(map)).toEqual([]);
      expect(map.errors).toEqual([]);
    });

    it("si les tessel·les de Meteosat no arriben, l'IR global, i en tornar, Meteosat", async () => {
      meteosatTilesDown = true;
      const map = await mountHealthy();
      expectMeteosat(map);
      await act(async () => { await sleep(CLOUD_RECHECK_MS + 100); });
      expectGlobal(map);
      meteosatTilesDown = false;
      await refresh();
      expectMeteosat(map);
      expect(map.errors).toEqual([]);
    }, 20000);

    it('si LibreWXR cau, a Europa no canvia res; a Amèrica, GOES, i en tornar el treu', async () => {
      const map = await mountHealthy();
      libreWxr = 'fail';
      await refresh();
      expectMeteosat(map);
      await lookAt(map, NEW_YORK);
      expect(goesTargets(map)).toEqual(GOES);
      expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);
      expect(visibleTargets(map, 'rad-', 0.5)).toHaveLength(1);

      libreWxr = LIBREWXR;
      await refresh();
      expectGlobal(map);
      expect(cameraMoves(map)).toEqual([]);
      expect(saved()).toMatchObject({ clouds: 'global' });
      expect(map.errors).toEqual([]);
    });

    it('si LibreWXR publica la llista però les tessel·les no arriben, també GOES', async () => {
      const map = await mountHealthy();
      cloudTilesDown = true;
      await lookAt(map, NEW_YORK);
      expectGlobal(map);
      const newest = [...map.sources.keys()].find((id) => id.startsWith('sat-src-'))!;
      const emptied = map.sources.get(newest);
      await act(async () => { await sleep(CLOUD_RECHECK_MS + 100); });
      expect(goesTargets(map)).toEqual(GOES);
      expect(ids(map, 'sat-layer-')).toEqual([]);

      // En tornar, l'IR global es crea de nou: Mapbox no torna a demanar les tessel·les que ja té buides.
      cloudTilesDown = false;
      await refresh();
      expectGlobal(map);
      expect(map.sources.get(newest)).toBeDefined();
      expect(map.sources.get(newest)).not.toBe(emptied);
      expect(map.errors).toEqual([]);
    }, 20000);

    it("en color, el GeoColour de Meteosat; en tornar a l'infraroig, l'IR del mateix satèl·lit", async () => {
      hdLatest = { layer: 'mtg', latest: MTG_LATEST, cadence: 600, source: 'caps', colour: { latest: MTG_LATEST, cadence: 600, source: 'caps' } };
      const map = await mountHealthy();
      await hd('Meteosat');
      expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtgColour-${MTG_LATEST}`]);
      expect(saved()).toMatchObject({ clouds: 'hd' });
      await press('radio', IR);
      expectMeteosat(map);
      expect(saved()).toMatchObject({ clouds: 'global' });
    });

    it("en color, amb Meteosat: l'IR global a sota només quan el mapa surt de la seva zona", async () => {
      const map = await mountHealthy();
      await hd('Meteosat');
      expectMeteosat(map);
      await lookAt(map, BARCELONA, 2);
      expect(visibleTargets(map, 'sat-layer-', 0.3)).toHaveLength(1);
      expect(hdTargets(map)).toEqual(METEOSAT);
      // Sempre a sota del satèl·lit triat.
      const order = map.layers.map((l) => l.id);
      expect(order.indexOf(visibleTargets(map, 'sat-layer-', 0.3)[0])).toBeLessThan(order.indexOf(METEOSAT[0]));
      await lookAt(map, BARCELONA, 5);
      expectMeteosat(map);
      expect(map.errors).toEqual([]);
    });

    it("en color, amb Meteosat: si les tessel·les no arriben, l'IR global a sota", async () => {
      meteosatTilesDown = true;
      const map = await mountHealthy();
      await hd('Meteosat');
      await act(async () => { await sleep(CLOUD_RECHECK_MS + 100); });
      expect(hdTargets(map)).toEqual(METEOSAT);
      expect(visibleTargets(map, 'sat-layer-', 0.3)).toHaveLength(1);
      expect(map.errors).toEqual([]);
    }, 20000);

    it("en color, on no arriba cap satèl·lit, l'IR global; ni en anar-hi ni en tornar es mou la càmera", async () => {
      const map = await mountHealthy();
      await hd('Meteosat');
      map.flights.length = 0;
      await lookAt(map, { lng: 79.1, lat: 21.1 });
      expectGlobal(map);
      expect(screen.getByText(/^Aquí no hi arriba cap satèl·lit en color/)).toBeTruthy();
      expect(saved()).toMatchObject({ clouds: 'hd' });
      await lookAt(map, BARCELONA);
      expect(hdTargets(map)).toEqual(METEOSAT);
      expect(map.flights).toEqual([]);
      expect(map.errors).toEqual([]);
    });

    it("sense núvols, o amb les masses d'aire, cap satèl·lit", async () => {
      const map = await mountHealthy();
      await pressAloft("Masses d'aire");
      expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);
      await press('radio', 'Cap');
      expect(ids(map, 'hd-')).toEqual([]);
      expect(visibleTargets(map, 'sat-layer-', 0.3)).toEqual([]);
    });

    it("si es perd el context WebGL, el mapa nou s'obre al zoom del radar, amb Meteosat", async () => {
      const map1 = await mountHealthy();
      await act(async () => { map1.emit('webglcontextlost', { originalEvent: { preventDefault() {} } }); await sleep(20); });
      const map2 = maps()[1];
      await act(async () => { map2.emit('load'); await sleep(50); });
      expect(map2.zoom).toBe(7);
      expectMeteosat(map2);
      expect(map2.errors).toEqual([]);
    }, 20000);

    it('al mapa de vent no hi són; en tornar al radar, sí', async () => {
      const props = { lat: 41.4, lon: 2.17, windOpenedAtSec: 0, showLayerMenu: true, setShowLayerMenu: () => {} };
      const { rerender } = render(<RadarMap {...props} view="radar" />);
      const map = maps()[maps().length - 1];
      await act(async () => { map.emit('load'); await sleep(30); });
      expectMeteosat(map);
      await act(async () => { rerender(<RadarMap {...props} view="wind" />); await sleep(30); });
      expect(ids(map, 'hd-')).toEqual([]);
      expect(visibleTargets(map, 'sat-layer-', 0.3)).toEqual([]);
      await act(async () => { rerender(<RadarMap {...props} view="radar" />); await sleep(30); });
      expectMeteosat(map);
      expect(map.errors).toEqual([]);
    });
  });

  it('la llegenda comença plegada; oberta mostra la precipitació i els llamps; sense pluja ni llamps no hi és', async () => {
    await mountRadar();
    expect(screen.queryByTestId('radar-legend')).toBeNull();
    const chip = screen.getByRole('button', { name: 'Llegenda' });
    expect(chip.getAttribute('aria-expanded')).toBe('false');

    await press('button', 'Llegenda');
    const legend = screen.getByTestId('radar-legend');
    expect(['Pluja o neu', 'Llamps'].map((r) => within(legend).queryByText(r) !== null)).toEqual([true, true]);
    expect(within(legend).getByRole('button', { name: 'Llegenda' }).getAttribute('aria-expanded')).toBe('true');

    // Sense la capa de pluja marxa la fila de la precipitació.
    await press('button', 'Pluja');
    expect(['Pluja o neu', 'Llamps'].map((r) => within(screen.getByTestId('radar-legend')).queryByText(r) !== null)).toEqual([false, true]);
    await press('button', 'Llamps');
    expect(screen.queryByTestId('radar-legend')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Llegenda' })).toBeNull();

    // Torna amb la pluja (encara oberta) i es plega amb el mateix botó.
    await press('button', 'Pluja');
    expect(screen.getByTestId('radar-legend')).toBeTruthy();
    await press('button', 'Llegenda');
    expect(screen.queryByTestId('radar-legend')).toBeNull();

    // Deixar-la oberta no es recorda: en tornar a obrir el radar, plegada.
    await press('button', 'Llegenda');
    cleanup();
    await mountRadar();
    expect(screen.queryByTestId('radar-legend')).toBeNull();
    expect(screen.getByRole('button', { name: 'Llegenda' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('desactivar els llamps treu les capes i la llegenda; tornar-los a activar les recrea', async () => {
    const map = await mountRadar();
    expect(ids(map, 'ltg-layer-').length).toBeGreaterThan(0);
    await press('button', 'Llegenda');
    expect(within(screen.getByTestId('radar-legend')).getByText('Llamps')).toBeTruthy();

    await press('button', 'Llamps');
    expect(ids(map, 'ltg-layer-')).toEqual([]);
    expect(within(screen.getByTestId('radar-legend')).queryByText('Llamps')).toBeNull();

    await press('button', 'Llamps');
    await act(async () => { await sleep(30); });
    expect(visibleTargets(map, 'ltg-layer-', 0.5)).toEqual([`ltg-layer-${LIGHTNING_LATEST}`, `ltg-layer-am-${AMERICAS_LATEST}`]);
    expect(map.errors).toEqual([]);
  });

  it('si el Lightning Imager va endarrerit (/lightning/latest null), no es crea cap capa de llamps de MTG', async () => {
    lightningLatest = null;
    const map = await mountRadar();
    await act(async () => { await sleep(30); });
    expect(ids(map, 'ltg-layer-').map((l) => l.id).filter(isMtgLightning)).toEqual([]);
    expect(ids(map, 'ltg-layer-am-').length).toBeGreaterThan(0);
  });

  it('si nowCOAST va endarrerit (/lightning/americas/latest null), no es crea cap capa de llamps d\'Amèrica', async () => {
    americasLatest = null;
    const map = await mountRadar();
    await act(async () => { await sleep(30); });
    expect(ids(map, 'ltg-layer-am-')).toEqual([]);
    expect(visibleTargets(map, 'ltg-layer-', 0.5)).toEqual([`ltg-layer-${LIGHTNING_LATEST}`]);
  });

  it("en color, a Europa: GeoColour de Meteosat per sobre del filtre de nit, i en triar l'infraroig es treu", async () => {
    const colourLatest = T0 + 7 * 600;
    hdLatest = { layer: 'mtg', latest: MTG_LATEST, cadence: 600, source: 'caps', colour: { latest: colourLatest, cadence: 600, source: 'caps' } };
    const map = await mountRadar();
    await hd('Meteosat');
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtgColour-${colourLatest}`]);
    expect(ids(map, 'hd-meteosat-layer-mtg-')).toEqual([]);
    expect(hdSource(map, `mtgColour-${colourLatest}`)?.tiles).toEqual([`https://sat.meteotoniai.com/hd/mtg/geocolour/v1/${colourLatest}/{z}/{x}/{y}.png`]);
    const order = map.layers.map((l) => l.id);
    expect(order.indexOf(`hd-meteosat-layer-mtgColour-${colourLatest}`)).toBeGreaterThan(order.indexOf('layer-night'));
    const paint = layer(map, `hd-meteosat-layer-mtgColour-${colourLatest}`)!.paint;
    expect([paint['raster-saturation'], paint['raster-contrast'], paint['raster-brightness-min']]).toEqual([0, 0, 0]);
    // Fotografia: opacitat plena a zoom baix (l'IR hi deixa veure el mapa base).
    expect(opacityAtZoom3(layer(map, `hd-meteosat-layer-mtgColour-${colourLatest}`)!)).toBe(1);

    await press('radio', IR);
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    expect(ids(map, 'hd-meteosat-layer-mtgColour-')).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem('meteoai_radar_layers')!)).toMatchObject({ clouds: 'global' });
    expect(map.errors).toEqual([]);
  });

  it('si GeoColour no està disponible (colour null), el mode color mostra l\'IR', async () => {
    hdLatest = { layer: 'mtg', latest: MTG_LATEST, cadence: 600, source: 'caps', colour: null };
    const map = await mountRadar();
    await hd('Meteosat');
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
  });

  it("el panell d'informació mostra l'atribució obligatòria d'EUMETSAT", async () => {
    await mountRadar();
    expect(screen.queryByText(/EUMETSAT/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.radarData)); await sleep(20); });
    const link = screen.getByText(/^Contains modified EUMETSAT Meteosat data \d{4}$/);
    expect(link.closest('a')?.getAttribute('href')).toBe('https://www.eumetsat.int/');
    expect(screen.getByText('NASA GIBS · NOAA/NESDIS · GOES (CIRA) · Himawari (JMA)').closest('a')?.getAttribute('href')).toBe('https://nasa-gibs.github.io/gibs-api-docs/');
    expect(screen.getByText('NOAA nowCOAST · NLDN/GLD360').closest('a')?.getAttribute('href')).toBe('https://nowcoast.noaa.gov/');
  });

  const gibsTargets = (m: FakeMapInstance, agency: string) => visibleTargets(m, `hd-${agency}-layer-`, 0.3);
  const gibsSource = (m: FakeMapInstance, agency: string, key: string) =>
    m.sources.get(`hd-${agency}-src-${key}`) as { tiles: string[]; bounds: number[]; tileSize: number; minzoom: number; maxzoom: number } | undefined;

  it('Himawari: una franja de GIBS per fotograma (cada 10 min) segons /hd/himawari/latest, en tessel·les de 256 px', async () => {
    const map = await mountRadar();
    expect(gibsCalls).toEqual([]);
    await hd('Himawari');
    expect(gibsCalls).toEqual(['https://sat.meteotoniai.com/hd/himawari/latest']);

    // El fotograma actual (el més nou) és posterior a l'última franja: la fa servir.
    expect(gibsTargets(map, 'himawari')).toEqual([`hd-himawari-layer-gibs-${GIBS_IR_LATEST}`]);
    const src = gibsSource(map, 'himawari', `gibs-${GIBS_IR_LATEST}`)!;
    expect(src.tiles).toEqual([`https://sat.meteotoniai.com/hd/gibs/v1/himawari/ir/${GIBS_IR_LATEST}/{z}/{x}/{y}.png`]);
    expect([src.tileSize, src.minzoom, src.maxzoom]).toEqual([256, 3, 6]);
    expect(src.bounds).toEqual([80, -60, 180, 66.4]);
    // La paleta realçada de GIBS es manté (saturació 0).
    expect(layer(map, `hd-himawari-layer-gibs-${GIBS_IR_LATEST}`)!.paint['raster-saturation']).toBe(0);

    // Reproduint: la imatge de cada fotograma; on GIBS té un forat, la de 10 min abans.
    await act(async () => { fireEvent.click(screen.getByLabelText(CA.btnPlay)); await sleep(20); });
    const seen = new Map<number, string>();
    const start = Date.now();
    while (seen.size < 6 && Date.now() - start < 15000) {
      await act(async () => { await sleep(20); });
      const frame = radarFrame(map);
      if (frame !== null && !seen.has(frame)) seen.set(frame, gibsTargets(map, 'himawari').join('+'));
    }
    expect(seen.get(T0 + 600)).toBe(`hd-himawari-layer-gibs-${T0 + 600}`);
    expect(seen.get(T0 + 3 * 600)).toBe(`hd-himawari-layer-gibs-${T0 + 3 * 600}`);
    expect(seen.get(GIBS_GAP)).toBe(`hd-himawari-layer-gibs-${T0 + 3 * 600}`);
    expect(seen.get(T0 + 5 * 600)).toBe(`hd-himawari-layer-gibs-${T0 + 5 * 600}`);
    expect(map.errors).toEqual([]);
  }, 20000);

  it('les línies de costa i fronteres surten amb l’infraroig d’Himawari, no amb Meteosat ni amb el GeoColor', async () => {
    const map = await mountRadar();
    const outlines = () => layer(map, 'layer-outlines')?.layout.visibility;
    await hd('Himawari');
    expect(outlines()).toBe('visible');
    const order = map.layers.map((l) => l.id);
    const himawari = order.findIndex((id) => id.startsWith('hd-himawari-layer-'));
    expect(himawari).toBeGreaterThan(-1);
    expect(himawari).toBeLessThan(order.indexOf('layer-outlines'));

    await hd('GOES');
    expect(outlines()).toBe('none');
    await hd('Meteosat');
    expect(outlines()).toBe('none');
    await press('radio', IR);
    expect(outlines()).toBe('none');
    expect(map.errors).toEqual([]);
  });

  it('GOES en color: GeoColor per sobre del filtre de nit fins al nivell 7; a l\'Àsia, Himawari en infraroig, i el menú ho diu', async () => {
    const map = await mountRadar();
    await hd('GOES');
    const key = `gibsColour-${GIBS_COLOUR_LATEST}`;
    expect(gibsTargets(map, 'goes')).toEqual([`hd-goes-layer-${key}`]);
    expect(ids(map, 'hd-goes-layer-gibs-')).toEqual([]);
    const src = gibsSource(map, 'goes', key)!;
    expect(src.tiles).toEqual([`https://sat.meteotoniai.com/hd/gibs/v1/goes/colour/${GIBS_COLOUR_LATEST}/{z}/{x}/{y}.png`]);
    expect(src.maxzoom).toBe(7);
    const order = map.layers.map((l) => l.id);
    expect(order.indexOf(`hd-goes-layer-${key}`)).toBeGreaterThan(order.indexOf('layer-night'));
    expect(opacityAtZoom3(layer(map, `hd-goes-layer-${key}`)!)).toBe(1);

    await hd('Himawari');
    expect(screen.getByRole('radio', { name: COLOUR }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/^El satèl·lit Himawari no té color/)).toBeTruthy();
    expect(ids(map, 'hd-goes-layer-')).toEqual([]);
    expect(gibsTargets(map, 'himawari')).toEqual([`hd-himawari-layer-gibs-${GIBS_IR_LATEST}`]);
    expect(gibsSource(map, 'himawari', `gibs-${GIBS_IR_LATEST}`)?.tiles[0]).toContain('/hd/gibs/v1/himawari/ir/');
    expect(gibsSource(map, 'himawari', `gibs-${GIBS_IR_LATEST}`)?.bounds).toEqual([80, -60, 180, 66.4]);
    expect(map.errors).toEqual([]);
  });

  it('sense /hd/goes/latest, GOES fa servir l\'IR a la desena del fotograma', async () => {
    gibsLatest = 'fail';
    const map = await mountRadar();
    await hd('GOES');
    // Els fotogrames de la prova són de fa dies: "ara − 40 min" no hi limita.
    expect(gibsTargets(map, 'goes')).toEqual([`hd-goes-layer-gibs-${T0 + 11 * 600}`]);
  });
});

// Aire fred en alçada (Airmass): quarta opció del selector de núvols.
describe('RadarMap — Aire fred en alçada (Airmass)', () => {
  const airmassTargets = (m: FakeMapInstance) => visibleTargets(m, 'hd-airmass-layer-', 0.3);
  const airmassSource = (m: FakeMapInstance, key: string) =>
    m.sources.get(`hd-airmass-src-${key}`) as { tiles: string[]; bounds: number[]; minzoom: number; maxzoom: number } | undefined;

  it("a Europa és l'Airmass de MSG, amb la quinzena de /airmass/latest, i ocupa el lloc dels núvols", async () => {
    const map = await mountRadar();
    await hd('Meteosat');
    expect(hdTargets(map)).toHaveLength(1);

    await pressAloft("Masses d'aire");
    const key = `airmassMsg-${AIRMASS_MSG_LATEST}`;
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-${key}`]);
    expect(airmassSource(map, key)).toMatchObject({
      tiles: [`https://sat.meteotoniai.com/airmass/v1/msg/${AIRMASS_MSG_LATEST}/{z}/{x}/{y}.png`],
      bounds: [-44.9, -66.4, 44.9, 66.4],
      minzoom: 3,
      maxzoom: 5,
    });
    // Ni satèl·lit HD ni IR global a sota.
    expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);
    expect(visibleTargets(map, 'sat-layer-', 0.3)).toEqual([]);
    expect(screen.getByRole('radio', { name: "Masses d'aire" }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('radiogroup', { name: 'Com es veuen els núvols' })).toBeNull();
    expect(screen.getByText(/una imatge cada 15 minuts; fora d'Europa i Àfrica, cada 3 hores$/)).toBeTruthy();
    expect(map.errors).toEqual([]);
  });

  it("segueix on mira el mapa: des de Barcelona, a Amèrica el mosaic, i en tornar a Europa, MSG", async () => {
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-airmassMsg-${AIRMASS_MSG_LATEST}`]);

    // Els núvols en color, a Amèrica; després, les masses d'aire una altra vegada.
    await hd('GOES');
    await pressAloft("Masses d'aire");
    const ring = `airmassRing-${AIRMASS_RING_LATEST}`;
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-${ring}`]);
    expect(ids(map, 'hd-airmass-layer-airmassMsg-')).toEqual([]);
    expect(screen.getByText('Aire fred, sec o càlid en altura (Airmass), una imatge cada 3 hores')).toBeTruthy();

    // Amb la capa a la vista, el mapa torna cap a Europa: fora el mosaic, i MSG.
    map.center = { lng: 10, lat: 45 };
    await act(async () => { map.emit('moveend'); await sleep(20); });
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-airmassMsg-${AIRMASS_MSG_LATEST}`]);
    expect(ids(map, 'hd-airmass-layer-airmassRing-')).toEqual([]);
    expect(screen.getByText(/una imatge cada 15 minuts; fora d'Europa i Àfrica, cada 3 hores$/)).toBeTruthy();
    expect(map.errors).toEqual([]);
  });

  it('mirant Europa, el mosaic mundial envolta la imatge de MSG, i la llegenda en diu l\'hora quan se\'n veu alguna part', async () => {
    const rest = (m: FakeMapInstance) => ids(m, 'hd-image-airmass-airmassRest-').map((l) => l.id);
    const move = async (m: FakeMapInstance, lng: number, ...then: string[]) => {
      m.center = { lng, lat: 45 };
      await act(async () => { m.emit('moveend'); then.forEach((ev) => m.emit(ev)); await sleep(20); });
    };
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    await act(async () => { map.emit('idle'); await sleep(20); });
    const [id] = rest(map);
    expect(rest(map)).toHaveLength(1);
    expect((map.sources.get(`${id}-src`) as { tiles: string[] }).tiles[0]).toContain('/airmass/v1/ring/');
    const order = map.layers.map((l) => l.id);
    const msg = order.indexOf(`hd-airmass-layer-airmassMsg-${AIRMASS_MSG_LATEST}`);
    for (const part of [id, `east-${id}`]) {
      expect(order.indexOf(part)).toBeGreaterThan(-1);
      expect(order.indexOf(part)).toBeLessThan(msg);
    }
    await press('button', /Llegenda/);
    const legend = () => screen.getByTestId('airmass-legend').textContent;
    expect(legend()).not.toContain('Resta del món');

    map.zoom = 2;
    await move(map, 10, 'idle');
    expect(legend()).toContain('Resta del món');

    // Cap a Amèrica i tornada, dues vegades: el del voltant no se'n va fins que el mapa ja té el mosaic sencer.
    for (let trip = 0; trip < 2; trip++) {
      await move(map, -95);
      expect(airmassTargets(map)[0]).toContain('airmassRing-');
      expect(rest(map), `viatge ${trip}`).toHaveLength(1);
      await act(async () => { map.emit('idle'); await sleep(20); });
      expect(rest(map)).toEqual([]);
      expect(legend()).not.toContain('Resta del món');
      // El repòs arriba just en acabar el moviment, abans que l'app hagi canviat de font.
      await move(map, 10, 'idle');
      await act(async () => { map.emit('idle'); await sleep(20); });
      expect(airmassTargets(map)[0]).toContain('airmassMsg-');
      expect(rest(map)).toHaveLength(1);
    }
    expect(map.errors).toEqual([]);
  });

  it('si MSG va endarrerit (msg null), el mosaic global de les 3 h', async () => {
    airmassLatest = { msg: null, ring: { latest: AIRMASS_RING_LATEST, cadence: 10800, source: 'caps' } };
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    const key = `airmassRing-${AIRMASS_RING_LATEST}`;
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-${key}`]);
    expect(airmassSource(map, key)?.tiles).toEqual([`https://sat.meteotoniai.com/airmass/v1/ring/${AIRMASS_RING_LATEST}/{z}/{x}/{y}.png`]);
    expect(airmassSource(map, key)?.bounds).toEqual([-180, -66.4, 180, 66.4]);
  });

  it('sense cap font disponible no es crea cap capa', async () => {
    airmassLatest = { msg: null, ring: null };
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    expect(ids(map, 'hd-airmass-layer-')).toEqual([]);
    expect(map.errors).toEqual([]);
  });

  it("amb el mapa allunyat del tot, la imatge de MSG també hi és, i se'n va amb l'altra", async () => {
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    const wide = `wide-hd-airmass-layer-airmassMsg-${AIRMASS_MSG_LATEST}`;
    expect(layer(map, wide)).toBeTruthy();
    // Només es veu la del fotograma: opacitat per sota de 2,5, el primer valor de la interpolació.
    const wideShown = map.layers.filter((l) => l.id.startsWith('wide-') && Number((l.paint['raster-opacity'] as unknown[])[4]) > 0.3).map((l) => l.id);
    expect(wideShown).toEqual([wide]);
    await press('radio', 'Núvols');
    expect(ids(map, 'wide-')).toEqual([]);
    expect([...map.sources.keys()].filter((id) => id.startsWith('wide-'))).toEqual([]);
    expect(map.errors).toEqual([]);
  });

  it("en tornar a Global s'alliberen les capes d'Airmass", async () => {
    const map = await mountRadar();
    await pressAloft("Masses d'aire");
    expect(airmassTargets(map)).toHaveLength(1);
    await press('radio', 'Núvols');
    expect(ids(map, 'hd-airmass-layer-')).toEqual([]);
    expect(screen.getByRole('radio', { name: 'Núvols' }).getAttribute('aria-checked')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem('meteoai_radar_layers')!)).toMatchObject({ clouds: 'global' });
  });

  it('les línies de costa i fronteres surten amb les Masses d’aire, sobre la imatge i sota el radar', async () => {
    const map = await mountRadar();
    expect(layer(map, 'layer-outlines')?.layout.visibility).toBe('none');
    expect((map.sources.get('outline-src') as { url: string }).url).toBe('mapbox://mapbox.country-boundaries-v1');

    await pressAloft("Masses d'aire");
    expect(layer(map, 'layer-outlines')?.layout.visibility).toBe('visible');
    const order = map.layers.map((l) => l.id);
    const at = (id: string) => order.indexOf(id);
    const airmass = order.find((id) => id.startsWith('hd-airmass-layer-'))!;
    const radar = order.find((id) => id.startsWith('rad-layer-'))!;
    expect(at(airmass)).toBeGreaterThan(-1);
    expect(at(airmass)).toBeLessThan(at('layer-outlines'));
    expect(at('layer-outlines')).toBeLessThan(at(radar));

    await press('radio', 'Núvols');
    expect(layer(map, 'layer-outlines')?.layout.visibility).toBe('none');
    expect(map.errors).toEqual([]);
  });

  it('la llegenda explica els colors i diu de quina hora és la imatge', async () => {
    await mountRadar();
    expect(screen.queryByTestId('airmass-legend')).toBeNull();
    await pressAloft("Masses d'aire");
    await press('button', 'Llegenda');
    const legend = within(screen.getByTestId('airmass-legend'));
    expect(legend.getByText('Aire fred')).toBeTruthy();
    expect(legend.getByText('Aire sec en altura')).toBeTruthy();
    expect(legend.getByText('El vermell marca el corrent en jet i el nucli de les DANA')).toBeTruthy();
    expect(legend.getByText('Aire càlid')).toBeTruthy();
    // (Sense i18n inicialitzat a les proves, el text surt sense interpolar.)
    expect(legend.getByText(/imatge de les/)).toBeTruthy();
  });

  it('es desa com a font de núvols i es recupera en obrir', async () => {
    await mountRadar();
    await pressAloft("Masses d'aire");
    expect(JSON.parse(window.localStorage.getItem('meteoai_radar_layers')!)).toMatchObject({ clouds: 'airmass' });
    cleanup();

    const map = await mountRadar();
    await act(async () => { await sleep(30); });
    expect(screen.getByRole('radio', { name: "Masses d'aire" }).getAttribute('aria-checked')).toBe('true');
    expect(airmassTargets(map)).toEqual([`hd-airmass-layer-airmassMsg-${AIRMASS_MSG_LATEST}`]);
  });
});

// Durant els partits de LaLiga, els operadors bloquegen sat.meteotoniai.com (IP compartides de Cloudflare): les
// línies temporals i les tessel·les del worker de satèl·lit passen per workers.dev (services/satProxyBase.ts).
describe('RadarMap — bloqueig de sat.meteotoniai.com', () => {
  const probe = vi.mocked(isWorkerReachable);
  const onlyFallback = () => probe.mockImplementation(async (base: string) => base === SAT_PROXY_FALLBACK_URL);
  let blocked: boolean;
  let calls: string[];
  beforeEach(() => {
    resetSatProxyBase();
    blocked = false;
    calls = [];
    // El worker fals de dalt, amb la principal tallada quan `blocked`.
    const worker = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(String(url));
      if (blocked && String(url).startsWith(`${SAT_PROXY_PRIMARY_URL}/`)) throw new TypeError('Failed to fetch');
      return worker(url, init);
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    probe.mockImplementation(async () => true);
    resetSatProxyBase();
  });

  /** Les URL de totes les fonts del worker de satèl·lit (qualsevol de les dues adreces). */
  const satProxyTiles = (m: FakeMapInstance) => [...m.sources.values()]
    .flatMap((s) => (s as { tiles?: string[] }).tiles ?? [])
    .filter((t) => t.startsWith(`${SAT_PROXY_PRIMARY_URL}/`) || t.startsWith(`${SAT_PROXY_FALLBACK_URL}/`));
  const onFallback = (m: FakeMapInstance) => satProxyTiles(m).every((t) => t.startsWith(`${SAT_PROXY_FALLBACK_URL}/`));

  it('si ja és bloquejat en obrir el radar, les franges i les capes es demanen a workers.dev', async () => {
    blocked = true;
    onlyFallback();
    const map = await mountRadar();
    await hd('Meteosat');

    expect(map.sources.get(`ltg-src-${LIGHTNING_LATEST}`)).toMatchObject({
      tiles: [`${SAT_PROXY_FALLBACK_URL}/lightning/v1/${LIGHTNING_LATEST}/{z}/{x}/{y}.png`]
    });
    expect(hdSource(map, `mtg-${MTG_LATEST}`)?.tiles).toEqual([`${SAT_PROXY_FALLBACK_URL}/hd/mtg/v1/${MTG_LATEST}/{z}/{x}/{y}.png`]);
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    // Totes les fonts del worker (llamps, HD i, si n'hi ha, l'IR global de LibreWXR).
    expect(onFallback(map)).toBe(true);
    expect(calls).toContain(`${SAT_PROXY_FALLBACK_URL}/lightning/latest`);
    expect(calls).toContain(`${SAT_PROXY_FALLBACK_URL}/hd/meteosat/latest`);
    expect(calls.filter((u) => u.startsWith(SAT_PROXY_PRIMARY_URL))).toEqual([]);
    expect(map.errors).toEqual([]);
  });

  it('si comença amb el radar obert, la primera crida que falla fa passar a workers.dev les capes ja creades', async () => {
    const map = await mountRadar();
    expect(map.sources.get(`ltg-src-${LIGHTNING_LATEST}`)).toMatchObject({
      tiles: [`${SAT_PROXY_PRIMARY_URL}/lightning/v1/${LIGHTNING_LATEST}/{z}/{x}/{y}.png`]
    });

    blocked = true;
    onlyFallback();
    // Els «Núvols» ja són de Meteosat: la primera crida nova és en anar a Amèrica.
    expect(hdSource(map, `mtg-${MTG_LATEST}`)?.tiles).toEqual([`${SAT_PROXY_PRIMARY_URL}/hd/mtg/v1/${MTG_LATEST}/{z}/{x}/{y}.png`]);
    const before = calls.length;
    await hd('GOES');
    await act(async () => { await sleep(30); });

    expect(calls.slice(before).some((u) => u.startsWith(SAT_PROXY_PRIMARY_URL))).toBe(true);
    expect(calls).toContain(`${SAT_PROXY_FALLBACK_URL}/hd/goes/latest`);
    await hd('Meteosat');
    expect(hdTargets(map)).toEqual([`hd-meteosat-layer-mtg-${MTG_LATEST}`]);
    expect(hdSource(map, `mtg-${MTG_LATEST}`)?.tiles).toEqual([`${SAT_PROXY_FALLBACK_URL}/hd/mtg/v1/${MTG_LATEST}/{z}/{x}/{y}.png`]);
    expect(map.sources.get(`ltg-src-${LIGHTNING_LATEST}`)).toMatchObject({
      tiles: [`${SAT_PROXY_FALLBACK_URL}/lightning/v1/${LIGHTNING_LATEST}/{z}/{x}/{y}.png`]
    });
    expect(onFallback(map)).toBe(true);
    expect(map.errors).toEqual([]);
  });

  it("una tessel·la del worker que no arriba per xarxa torna a triar l'adreça; un 404, no", async () => {
    const map = await mountRadar();
    const sourceId = `ltg-src-${LIGHTNING_LATEST}`;
    blocked = true;
    onlyFallback();
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + WORKER_RECHECK_MIN_MS + 1000);
    const probes = probe.mock.calls.length;

    // Tessel·la fora de rang: el worker hi és.
    await act(async () => { map.emit('error', { error: { status: 404, message: 'Not Found' }, sourceId }); await sleep(30); });
    expect(probe.mock.calls.length).toBe(probes);
    expect(onFallback(map)).toBe(false);

    await act(async () => {
      map.emit('error', { error: { message: `Failed to fetch ${SAT_PROXY_PRIMARY_URL}/lightning/v1/${LIGHTNING_LATEST}/5/16/11.png` }, sourceId });
      await sleep(30);
    });
    expect(probe.mock.calls.slice(probes).map((c) => c[0])).toEqual([SAT_PROXY_PRIMARY_URL, SAT_PROXY_FALLBACK_URL]);
    expect(map.sources.get(sourceId)).toMatchObject({
      tiles: [`${SAT_PROXY_FALLBACK_URL}/lightning/v1/${LIGHTNING_LATEST}/{z}/{x}/{y}.png`]
    });
    expect(onFallback(map)).toBe(true);
  });
});

describe('«Ara · 6 dies»: la previsió de la temperatura', () => {
  const HOUR = 3600;
  // Què ha demanat el mapa a la temperatura i a les isobares, i quines hores ja es veuen.
  let asked: Array<{ frameTimestamp: number | null; level?: string; prefetchSecs?: ReadonlyArray<number> }>;
  let isobarHours: Array<number | null>;
  let ready: Set<number>;
  let isobarState: 'loading' | 'ready';
  const sampleAt = vi.fn(async () => ({ kind: 'temperature', celsius: 7.4, label: 'AROME HD', validSec: T0 }));

  beforeEach(() => {
    asked = [];
    isobarHours = [];
    ready = new Set();
    isobarState = 'ready';
    tempSteps.surface = [0, 1, 2, 3, 4, 5].map((k) => T0 + k * HOUR);
    tempSteps.mid = [0, 3, 6].map((k) => T0 + k * HOUR);
    tempProbe.fake = (p) => {
      asked.push(p);
      const at = p.frameTimestamp;
      const isReady = at !== null && ready.has(at);
      return { state: isReady ? 'ready' : 'loading', label: 'AROME HD', validSec: at, readyAtSec: isReady ? at : null, chain: null, sampleAt };
    };
    tempProbe.isobars = (p) => {
      if (p.enabled) isobarHours.push(p.frameTimestamp);
      return { state: p.enabled ? isobarState : 'off', validSec: p.frameTimestamp, step: 4, level: 'surface' };
    };
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'airmass', airmassSurface: true, isobars: true, night: true, lightning: true }));
  });
  afterEach(() => { tempProbe.fake = null; tempProbe.isobars = null; });

  const bar = () => screen.getByRole('slider', { name: CA.temperatureTimeline });
  const play = () => within(screen.getByTestId('temperature-timeline')).queryByLabelText(CA.btnPlay);
  const lastAsked = () => asked[asked.length - 1];
  const wait = (ms: number) => act(async () => { await sleep(ms); });
  const visibleRain = (m: FakeMapInstance) => visibleTargets(m, 'rad-layer-', 0.5);
  const open = async (props: Partial<Parameters<typeof RadarMap>[0]> = {}) => {
    const base = { lat: 41.4, lon: 2.17, view: 'radar' as const, windOpenedAtSec: T0, showLayerMenu: false, setShowLayerMenu: () => {}, ...props };
    const utils = render(<RadarMap {...base} />);
    const map = maps()[maps().length - 1];
    await act(async () => { map.emit('load'); await sleep(50); });
    return { map, rerender: (next: Partial<Parameters<typeof RadarMap>[0]>) => utils.rerender(<RadarMap {...base} {...next} />) };
  };

  it('sense la temperatura ni la pluja no hi ha el botó', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'none', precip: false }));
    await open();
    expect(screen.queryByTestId('map-span')).not.toBeInTheDocument();
    expect(screen.queryByTestId('temperature-timeline')).not.toBeInTheDocument();
  });

  it('«6 dies» canvia la barra, amaga la pluja i els llamps i porta les isobares a la mateixa hora; «Ara» ho desfà', async () => {
    const onSpanChange = vi.fn();
    const { map } = await open({ onSpanChange });
    expect(visibleRain(map)).toHaveLength(1);
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();

    await press('button', CA.mapSpanForecast);
    expect(onSpanChange).toHaveBeenLastCalledWith('forecast');
    expect(screen.queryByRole('slider', { name: CA.radarTimeline })).not.toBeInTheDocument();
    expect(visibleRain(map)).toEqual([]);
    expect(map.layers.filter((l) => l.id.startsWith('ltg-') && Number(l.paint['raster-opacity']) > 0.01)).toEqual([]);
    expect(lastAsked().frameTimestamp).toBe(T0);

    fireEvent.change(bar(), { target: { value: '3' } });
    await wait(200);
    expect(lastAsked().frameTimestamp).toBe(T0 + 3 * HOUR);
    expect(isobarHours[isobarHours.length - 1]).toBe(T0 + 3 * HOUR);

    await press('button', CA.mapSpanNow);
    expect(onSpanChange).toHaveBeenLastCalledWith('radar');
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
    expect(visibleRain(map)).toHaveLength(1);
    expect(map.errors).toEqual([]);
  });

  it('en arrossegar la barra, les hores per on es passa no es demanen', async () => {
    await open();
    await press('button', CA.mapSpanForecast);
    await wait(150);
    asked = [];
    for (const v of ['1', '2', '3', '4']) fireEvent.change(bar(), { target: { value: v } });
    await wait(250);
    expect([...new Set(asked.map((p) => p.frameTimestamp))]).toEqual([T0, T0 + 4 * HOUR]);
  });

  it('la reproducció espera que cada hora es vegi, i demana per avançat les següents', async () => {
    const { rerender } = await open();
    await press('button', CA.mapSpanForecast);
    fireEvent.click(play()!);
    await wait(1300);
    // L'hora encara es llegeix: no avança.
    expect(bar()).toHaveValue('0');
    expect(lastAsked().prefetchSecs).toEqual([1, 2, 3, 4].map((k) => T0 + k * HOUR));
    ready.add(T0);
    // El doble no avisa quan canvia: es torna a dibuixar el mapa perquè el miri.
    rerender({ setShowLayerMenu: () => {} });
    await wait(1200);
    expect(bar()).toHaveValue('1');
    await wait(1200);
    expect(bar()).toHaveValue('1');
  }, 20000);

  it('l\'última hora atura la reproducció, i tornar a reproduir comença pel principi', async () => {
    tempSteps.surface = [T0, T0 + HOUR];
    ready = new Set(tempSteps.surface);
    await open();
    await press('button', CA.mapSpanForecast);
    fireEvent.click(play()!);
    await wait(1200);
    expect(bar()).toHaveValue('1');
    expect(play()).not.toBeInTheDocument();
    await wait(1200);
    expect(bar()).toHaveValue('1');
    expect(play()).toBeInTheDocument();
    fireEvent.click(play()!);
    expect(bar()).toHaveValue('0');
  }, 20000);

  it('el valor de la barra és el que diu el mapa quan l\'hora ja es veu', async () => {
    ready.add(T0);
    await open();
    await press('button', CA.mapSpanForecast);
    await wait(100);
    expect(bar().getAttribute('aria-valuetext')).toMatch(/7°$/);
  });

  it('passar al vent torna al radar: en sortir-ne no queda la previsió', async () => {
    const onSpanChange = vi.fn();
    const { rerender } = await open({ onSpanChange });
    await press('button', CA.mapSpanForecast);
    rerender({ onSpanChange, view: 'wind' });
    await wait(30);
    expect(screen.queryByTestId('map-span')).not.toBeInTheDocument();
    expect(onSpanChange).toHaveBeenLastCalledWith('radar');
    rerender({ onSpanChange, view: 'radar' });
    await wait(30);
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
  });

  it('al menú, el que és d\'ara mateix no es pot tocar; en triar els núvols, es torna a «Ara»', async () => {
    const { rerender } = await open();
    await press('button', CA.mapSpanForecast);
    rerender({ showLayerMenu: true });
    await wait(30);
    expect(screen.getAllByText(CA.layerNowOnly).length).toBeGreaterThan(0);
    await press('radio', 'Núvols');
    expect(within(screen.getByTestId('map-span')).getByRole('button', { pressed: true })).toHaveTextContent(CA.mapSpanNow);
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
  });

  it('al menú, la Pluja posa la prevista en lloc de la temperatura, sense sortir dels 6 dies', async () => {
    tempSteps.rain = [0, 1, 2].map((k) => T0 + k * HOUR);
    const onSpanChange = vi.fn();
    const { rerender } = await open({ onSpanChange });
    await press('button', CA.mapSpanForecast);
    expect(onSpanChange).toHaveBeenLastCalledWith('forecast');
    rerender({ onSpanChange, showLayerMenu: true });
    await wait(30);
    await press('button', 'Pluja');
    expect(onSpanChange).toHaveBeenLastCalledWith('rain');
    expect(screen.getByRole('slider', { name: CA.rainForecastTimeline })).toBeInTheDocument();
    tempSteps.rain = [];
  });

  it('en canviar de nivell es queda a l\'hora que es mirava', async () => {
    const { rerender } = await open();
    await press('button', CA.mapSpanForecast);
    fireEvent.change(bar(), { target: { value: '4' } });
    await wait(200);
    rerender({ showLayerMenu: true });
    await wait(30);
    await pressAloft(/850 hPa/);
    await wait(200);
    // A 850 hPa hi ha les 0, 3 i 6 h: la més propera a la quarta.
    expect(lastAsked()).toMatchObject({ level: 'mid', frameTimestamp: T0 + 3 * HOUR });
  });
});

describe('«6 dies» amb la pluja: la previsió del model', () => {
  const HOUR = 3600;
  let asked: Array<{ frameTimestamp: number | null; level?: string; enabled?: boolean; rainTheme?: string }>;
  let ready: boolean;
  const sampleAt = vi.fn(async () => ({ kind: 'rain', mmPerHour: 1.24, label: 'ECMWF', validSec: T0, hours: 1 }));

  beforeEach(() => {
    asked = [];
    ready = true;
    tempSteps.rain = [0, 1, 2, 3].map((k) => T0 + k * HOUR);
    tempProbe.fake = (p) => {
      asked.push(p);
      const at = p.frameTimestamp;
      return { state: ready ? 'ready' : 'loading', label: 'ECMWF', validSec: at, hours: 1, readyAtSec: ready ? at : null, chain: null, sampleAt };
    };
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'hd', precip: true, lightning: true, isobars: false }));
  });
  afterEach(() => { tempProbe.fake = null; });

  const bar = () => screen.getByRole('slider', { name: CA.rainForecastTimeline });
  const wait = (ms: number) => act(async () => { await sleep(ms); });
  const drawn = (m: FakeMapInstance) => [
    ...visibleTargets(m, 'rad-layer-', 0.5), ...hdTargets(m),
    ...m.layers.filter((l) => l.id.startsWith('ltg-') && Number(l.paint['raster-opacity']) > 0.01).map((l) => l.id)
  ];
  const open = async (props: Partial<Parameters<typeof RadarMap>[0]> = {}) => {
    const base = { lat: 41.4, lon: 2.17, view: 'radar' as const, windOpenedAtSec: T0, showLayerMenu: false, setShowLayerMenu: () => {}, ...props };
    const utils = render(<RadarMap {...base} />);
    const map = maps()[maps().length - 1];
    await act(async () => { map.emit('load'); await sleep(50); });
    return { map, rerender: (next: Partial<Parameters<typeof RadarMap>[0]>) => utils.rerender(<RadarMap {...base} {...next} />) };
  };

  it('canvia la barra, amaga el radar i el satèl·lit i diu que és una previsió; «Ara» ho desfà', async () => {
    const onSpanChange = vi.fn();
    const { map } = await open({ onSpanChange });
    expect(asked[asked.length - 1].enabled).toBe(false);
    expect(drawn(map).length).toBeGreaterThan(1);
    expect(screen.queryByTestId('rain-forecast-badge')).not.toBeInTheDocument();

    await press('button', CA.mapSpanForecast);
    await wait(100);
    expect(onSpanChange).toHaveBeenLastCalledWith('rain');
    expect(drawn(map)).toEqual([]);
    expect(asked[asked.length - 1]).toMatchObject({ enabled: true, level: 'rain', rainTheme: 'dark', frameTimestamp: T0 });
    expect(screen.getByTestId('rain-forecast-badge')).toHaveTextContent(/Pluja previstaECMWF · \d\d:\d\d–\d\d:\d\d/);
    expect(bar().getAttribute('aria-valuetext')).toMatch(/1,2 mm\/h$/);

    fireEvent.change(bar(), { target: { value: '2' } });
    await wait(200);
    expect(asked[asked.length - 1].frameTimestamp).toBe(T0 + 2 * HOUR);

    await press('button', CA.mapSpanNow);
    expect(onSpanChange).toHaveBeenLastCalledWith('radar');
    expect(screen.queryByTestId('rain-forecast-badge')).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
    expect(drawn(map).length).toBeGreaterThan(1);
    expect(map.errors).toEqual([]);
  });

  it('triar el satèl·lit que ja hi havia torna al radar; triar la temperatura continua a 6 dies', async () => {
    tempSteps.surface = [0, 1, 2].map((k) => T0 + k * HOUR);
    const { rerender } = await open();
    await press('button', CA.mapSpanForecast);
    rerender({ showLayerMenu: true });
    await wait(30);
    await press('radio', 'Núvols');
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
    await press('button', CA.mapSpanForecast);
    await press('radio', 'Temperatura');
    expect(screen.getByRole('slider', { name: CA.temperatureTimeline })).toBeInTheDocument();
    expect(screen.queryByTestId('rain-forecast-badge')).not.toBeInTheDocument();
    // I treure-la deixa la pluja a 6 dies.
    await press('radio', 'Cap');
    expect(bar()).toBeInTheDocument();
  });

  it('apagar la Pluja torna al radar', async () => {
    const { rerender } = await open();
    await press('button', CA.mapSpanForecast);
    rerender({ showLayerMenu: true });
    await wait(30);
    await press('button', 'Pluja');
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
    expect(within(screen.getByTestId('map-span')).getByRole('button', { pressed: true })).toHaveTextContent(CA.mapSpanNow);
  });
});

describe('«Ara · 24 h»: les últimes hores del satèl·lit', () => {
  const HOUR = 3600;
  const IR_STEPS = satelliteHistorySteps({ variant: 'mtg', latest: MTG_LATEST });
  const LAST = IR_STEPS.length - 1;
  let isobarHours: Array<number | null>;

  beforeEach(() => {
    isobarHours = [];
    tempProbe.isobars = (p) => {
      if (p.enabled) isobarHours.push(p.frameTimestamp);
      return { state: p.enabled ? 'ready' : 'off', validSec: p.frameTimestamp, step: 4, level: 'surface' };
    };
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'hd', isobars: true, lightning: true, precip: true }));
  });
  afterEach(() => { tempProbe.isobars = null; });

  const bar = () => screen.getByRole('slider', { name: CA.satelliteTimeline });
  const play = () => within(screen.getByTestId('satellite-timeline')).queryByLabelText(CA.btnPlay);
  const wait = (ms: number) => act(async () => { await sleep(ms); });
  const history = (m: FakeMapInstance) => ids(m, 'hd-image-').map((l) => l.id.replace('hd-image-', ''));
  const shown = (m: FakeMapInstance) => visibleTargets(m, 'hd-image-', 0.3).map((id) => id.replace('hd-image-', ''));
  /** Arriben totes les tessel·les que s'han demanat. */
  const arrive = (m: FakeMapInstance) => act(async () => { m.emit('idle'); await sleep(20); });
  const open = async (props: Partial<Parameters<typeof RadarMap>[0]> = {}) => {
    const base = { lat: 41.4, lon: 2.17, view: 'radar' as const, windOpenedAtSec: T0, showLayerMenu: false, setShowLayerMenu: () => {}, ...props };
    const utils = render(<RadarMap {...base} />);
    const map = maps()[maps().length - 1];
    await act(async () => { map.emit('load'); await sleep(50); });
    return { map, rerender: (next: Partial<Parameters<typeof RadarMap>[0]>) => utils.rerender(<RadarMap {...base} {...next} />) };
  };

  const buttons = () => within(screen.getByTestId('map-span')).getAllByRole('button').map((b) => b.textContent);

  it('sense satèl·lit, o on no n\'arriba cap, no hi ha «24 h»', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'none' }));
    await open();
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanForecast]);
    cleanup();
    // L'Índia: ni Meteosat ni Himawari.
    const toIndia = (m: FakeMapInstance) => act(async () => { m.center = { lng: 75, lat: 21 }; m.emit('moveend'); await sleep(20); });
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'global' }));
    const { map } = await open();
    await toIndia(map);
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanForecast]);
    // Qui ja mira les 24 h i hi passa en moure el mapa, no en surt.
    await lookFrom(map, 'Meteosat');
    await press('button', CA.mapSpanHistory);
    await toIndia(map);
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanHistory, CA.mapSpanForecast]);
    expect(bar()).toBeInTheDocument();
  });

  it('amb els núvols en infraroig, les 24 h són del satèl·lit que veu millor on mira el mapa', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'global' }));
    const { map } = await open();
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanHistory, CA.mapSpanForecast]);
    await press('button', CA.mapSpanHistory);
    await arrive(map);
    expect(shown(map)).toEqual([`meteosat-mtg-${MTG_LATEST}`]);

    // A Amèrica «Ara» és de l'IR global, que no té imatges de tan enrere: les 24 h, de GOES. La càmera no es mou.
    map.flights.length = 0;
    await lookFrom(map, 'GOES');
    await wait(150);
    await arrive(map);
    expect(shown(map)).toEqual([`goes-gibs-${GIBS_IR_LATEST}`]);
    expect(map.flights).toEqual([]);
    await press('button', CA.mapSpanNow);
    expect(history(map)).toEqual([]);
    expect(visibleTargets(map, 'sat-layer-', 0.3)).toHaveLength(1);
    expect(map.errors).toEqual([]);
  });

  it('sense la pluja, «Ara · 24 h»; amb la pluja, també «6 dies»', async () => {
    const { rerender } = await open({ showLayerMenu: true });
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanHistory, CA.mapSpanForecast]);
    await press('button', 'Pluja');
    rerender({ showLayerMenu: false });
    expect(buttons()).toEqual([CA.mapSpanNow, CA.mapSpanHistory]);
  });

  it('«24 h» posa l\'última imatge sense parpelleig, amaga la pluja i els llamps i canvia la barra; «Ara» ho desfà', async () => {
    const onSpanChange = vi.fn();
    const { map } = await open({ onSpanChange });
    expect(hdTargets(map)).toHaveLength(1);

    await press('button', CA.mapSpanHistory);
    expect(onSpanChange).toHaveBeenLastCalledWith('history');
    expect(screen.queryByRole('slider', { name: CA.radarTimeline })).not.toBeInTheDocument();
    expect(bar()).toHaveValue(String(LAST));
    expect(visibleTargets(map, 'rad-layer-', 0.5)).toEqual([]);
    expect(map.layers.filter((l) => l.id.startsWith('ltg-') && Number(l.paint['raster-opacity']) > 0.01)).toEqual([]);
    // Mentre la imatge de les 24 h carrega, encara es veu la de l'animació.
    expect(history(map)).toEqual([`meteosat-mtg-${MTG_LATEST}`]);
    expect(shown(map)).toEqual([]);
    expect(hdTargets(map)).toHaveLength(1);
    await arrive(map);
    expect(shown(map)).toEqual([`meteosat-mtg-${MTG_LATEST}`]);
    expect(ids(map, 'hd-meteosat-layer-')).toEqual([]);

    await press('button', CA.mapSpanNow);
    expect(onSpanChange).toHaveBeenLastCalledWith('radar');
    expect(history(map)).toEqual([]);
    expect(hdTargets(map)).toHaveLength(1);
    expect(visibleTargets(map, 'rad-layer-', 0.5)).toHaveLength(1);
    expect(map.errors).toEqual([]);
  });

  it('en moure la barra, la imatge i les isobares d\'aquella hora; les del camí no es demanen', async () => {
    const { map } = await open();
    await press('button', CA.mapSpanHistory);
    await arrive(map);
    await wait(150);
    const added: string[] = [];
    const add = map.sources.set.bind(map.sources);
    map.sources.set = (id, spec) => { added.push(id); return add(id, spec); };
    for (const v of ['20', '15', '10', '3']) fireEvent.change(bar(), { target: { value: v } });
    await wait(250);
    await arrive(map);
    expect(added.filter((id) => id.startsWith('hd-image-'))).toEqual([`hd-image-meteosat-mtg-${IR_STEPS[3]}-src`]);
    expect(shown(map)).toEqual([`meteosat-mtg-${IR_STEPS[3]}`]);
    expect(isobarHours[isobarHours.length - 1]).toBe(IR_STEPS[3]);
    expect(IR_STEPS[3]).toBeLessThan(MTG_LATEST - 20 * HOUR);
  });

  it('la reproducció comença 24 h enrere, espera cada imatge i en llegeix tres per avançat', async () => {
    const { map } = await open();
    await press('button', CA.mapSpanHistory);
    await arrive(map);
    fireEvent.click(play()!);
    await wait(900);
    // La primera encara carrega: no avança, i es continua veient l'última.
    expect(bar()).toHaveValue('0');
    expect(shown(map)).toEqual([`meteosat-mtg-${MTG_LATEST}`]);
    await arrive(map);
    expect(shown(map)).toEqual([`meteosat-mtg-${IR_STEPS[0]}`]);
    expect(history(map)).toEqual([0, 1, 2, 3].map((k) => `meteosat-mtg-${IR_STEPS[k]}`));
    await wait(700);
    expect(bar()).toHaveValue('1');
  }, 20000);

  it('s\'atura a l\'última imatge', async () => {
    const { map } = await open();
    await press('button', CA.mapSpanHistory);
    fireEvent.change(bar(), { target: { value: String(LAST - 1) } });
    await wait(150);
    fireEvent.click(play()!);
    for (let i = 0; i < 6; i++) { await arrive(map); await wait(300); }
    expect(bar()).toHaveValue(String(LAST));
    expect(play()).toBeInTheDocument();
    expect(shown(map)).toEqual([`meteosat-mtg-${MTG_LATEST}`]);
  }, 20000);

  it('en moure el mapa cap a un altre satèl·lit es queda a l\'hora que es mirava; amb la temperatura, torna al radar', async () => {
    const { map, rerender } = await open();
    await press('button', CA.mapSpanHistory);
    fireEvent.change(bar(), { target: { value: '10' } });
    await wait(150);
    rerender({ showLayerMenu: true });
    await wait(30);
    expect(screen.getAllByText('Només a «Ara»').length).toBeGreaterThan(0);
    await lookFrom(map, 'GOES');
    await wait(250);
    expect(history(map)).toContain(`goes-gibsColour-${IR_STEPS[10]}`);
    await press('radio', 'Temperatura');
    expect(history(map)).toEqual([]);
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
    expect(map.errors).toEqual([]);
  });

  it('les Masses d\'aire fora de la zona de Meteosat, amb el mosaic de cada 3 h', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'airmass' }));
    const { map } = await open({ lat: 40, lon: -90 });
    await act(async () => { map.center = { lng: -90, lat: 40 }; map.emit('moveend'); await sleep(20); });
    await press('button', CA.mapSpanHistory);
    await arrive(map);
    expect(bar()).toHaveAttribute('max', '8');
    expect(shown(map)).toEqual([`airmass-airmassRing-${AIRMASS_RING_LATEST}`]);
  });

  it('l\'ombra de la nit és la de l\'hora de la imatge que es veu, i en tornar a «Ara», la d\'ara', async () => {
    window.localStorage.setItem('meteoai_radar_layers', JSON.stringify({ clouds: 'hd', night: true }));
    const { map } = await open();
    const night = () => JSON.stringify((map.sources.get('night-source') as { data: unknown }).data);
    await press('button', CA.mapSpanHistory);
    await arrive(map);
    await wait(150);
    fireEvent.change(bar(), { target: { value: '4' } });
    await wait(200);
    // Mentre la imatge carrega, encara la de l'anterior.
    expect(night()).toBe(JSON.stringify(computeNightFeatures(MTG_LATEST * 1000)));
    await arrive(map);
    expect(night()).toBe(JSON.stringify(computeNightFeatures(IR_STEPS[4] * 1000)));
    await press('button', CA.mapSpanNow);
    expect(night()).not.toBe(JSON.stringify(computeNightFeatures(IR_STEPS[4] * 1000)));
  });

  it('passar al vent torna a «Ara»', async () => {
    const onSpanChange = vi.fn();
    const { map, rerender } = await open({ onSpanChange });
    await press('button', CA.mapSpanHistory);
    rerender({ onSpanChange, view: 'wind' });
    await wait(30);
    expect(onSpanChange).toHaveBeenLastCalledWith('radar');
    expect(history(map)).toEqual([]);
    rerender({ onSpanChange, view: 'radar' });
    await wait(30);
    expect(screen.getByRole('slider', { name: CA.radarTimeline })).toBeInTheDocument();
  });
});
