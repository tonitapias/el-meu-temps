// src/utils/hdRaster.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import type { Map as MapboxMap } from 'mapbox-gl';
import { addHdRaster, HIDDEN_OPACITY, hdRasterSourceOf, isHdRasterLoaded, removeHdRaster, setHdRasterOpacity } from './hdRaster';
import { HD_VARIANTS, Z_LAYERS, type HdVariant } from './radarPhysics';

interface Source { tiles: string[]; tileSize: number; minzoom: number; maxzoom: number; bounds: number[] }
interface Layer { id: string; source?: string; minzoom?: number; maxzoom?: number; paint: Record<string, unknown>; layout: Record<string, unknown> }

class FakeMap {
  layers: Layer[] = [Z_LAYERS.PIS_4_FILTER, Z_LAYERS.PIS_4A_AIRMASS_REST, Z_LAYERS.PIS_4B_OUTLINES, Z_LAYERS.PIS_5_HIGH_ATMOS].map((id) => ({ id, paint: {}, layout: {} }));
  sources = new Map<string, Source>();
  loading = new Set<string>();
  addSource(id: string, s: Source) { this.sources.set(id, s); }
  getSource(id: string) { return this.sources.get(id); }
  removeSource(id: string) { this.sources.delete(id); }
  isSourceLoaded(id: string) { return !this.loading.has(id); }
  addLayer(l: Layer, before: string) { this.layers.splice(this.layers.findIndex((x) => x.id === before), 0, { ...l, paint: { ...l.paint }, layout: { ...l.layout } }); }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
  setPaintProperty(id: string, k: string, v: unknown) { this.getLayer(id)!.paint[k] = v; }
  setLayoutProperty(id: string, k: string, v: unknown) { this.getLayer(id)!.layout[k] = v; }
}

let map: FakeMap;
const real = () => map as unknown as MapboxMap;
const add = (variant: HdVariant, opacity = 1) =>
  addHdRaster(real(), { layerId: 'hd-x', sourceId: 'hd-x-src', variant }, variant.startsWith('airmass') ? 'airmass' : 'meteosat', 1000, 'https://sat', opacity);
const added = () => map.layers.map((l) => l.id).filter((id) => id.includes('hd-x'));

/** El nivell de quadres que demana Mapbox (Transform.coveringZoomLevel d'una font ràster); null si és per sota del seu mínim. */
const tileLevel = (s: Source, zoom: number) => {
  const z = Math.round(zoom + Math.log2(512 / s.tileSize));
  return z < s.minzoom ? null : Math.min(z, s.maxzoom);
};
/** Les capes que dibuixen alguna cosa a un zoom, amb el nivell de quadres. */
const drawn = (zoom: number) => added().flatMap((id) => {
  const l = map.getLayer(id)!;
  if ((l.minzoom && zoom < l.minzoom) || (l.maxzoom && zoom >= l.maxzoom)) return [];
  const level = tileLevel(map.getSource(l.source!)!, zoom);
  // ['interpolate', ['linear'], ['zoom'], z, opacitat, z, opacitat…]: el primer tram és el que compta en aquests zooms.
  const [z0, op0, z1, op1] = (l.paint['raster-opacity'] as unknown[]).slice(3) as number[];
  const opacity = op0 + (op1 - op0) * Math.min(1, Math.max(0, (zoom - z0) / (z1 - z0)));
  return level === null || opacity < 0.1 ? [] : [`${id} z${level}`];
});

describe('hdRaster', () => {
  beforeEach(() => { map = new FakeMap(); });

  it('les Masses d\'aire de Meteosat es veuen a tots els zooms: de lluny amb una capa, de prop amb l\'altra i, al mig, amb totes dues', () => {
    add('airmassMsg');
    expect(drawn(2)).toEqual(['wide-hd-x z3']);
    expect(drawn(2.49)).toEqual(['wide-hd-x z3']);
    expect(drawn(2.5)).toEqual(['hd-x z3', 'wide-hd-x z3']);
    expect(drawn(2.98)).toEqual(['hd-x z3']);
    expect(drawn(3)).toEqual(['hd-x z3']);
    expect(drawn(4)).toEqual(['hd-x z4']);
    expect(drawn(7)).toEqual(['hd-x z5']);
  });

  it('la capa de la vista allunyada és la mateixa imatge, al mateix lloc, i a partir del zoom 3 no existeix', () => {
    add('airmassMsg');
    expect(map.getSource('wide-hd-x-src')!.tiles).toEqual(map.getSource('hd-x-src')!.tiles);
    expect(map.getSource('wide-hd-x-src')!.bounds).toEqual(HD_VARIANTS.airmassMsg.bounds);
    expect(map.getLayer('wide-hd-x')!.maxzoom).toBe(3);
    const order = map.layers.map((l) => l.id);
    expect(order.indexOf('wide-hd-x')).toBeLessThan(order.indexOf(Z_LAYERS.PIS_4B_OUTLINES));
    expect(order.indexOf('wide-hd-x')).toBeGreaterThan(order.indexOf(Z_LAYERS.PIS_4_FILTER));
  });

  it('totes les imatges de satèl·lit tenen quadres al zoom més allunyat del mapa', () => {
    (Object.keys(HD_VARIANTS) as HdVariant[]).forEach((variant) => {
      map = new FakeMap();
      add(variant);
      // El mosaic que envolta Meteosat són dues meitats, l'oest i l'est.
      expect(drawn(2), variant).toHaveLength(variant === 'airmassRest' ? 2 : 1);
      expect(added(), variant).toHaveLength(variant === 'airmassMsg' || variant === 'airmassRest' ? 2 : 1);
    });
  });

  it('el mosaic va sota Meteosat encara que es posi després, i entre tots dos no queda cap forat ni cap quadre repetit', () => {
    addHdRaster(real(), { layerId: 'hd-msg', sourceId: 'hd-msg-src', variant: 'airmassMsg' }, 'airmass', 1000, 'https://sat', 1);
    add('airmassRest');
    const order = map.layers.map((l) => l.id);
    for (const rest of ['hd-x', 'east-hd-x']) {
      expect(order.indexOf(rest)).toBeGreaterThan(order.indexOf(Z_LAYERS.PIS_4_FILTER));
      for (const msg of ['hd-msg', 'wide-hd-msg']) expect(order.indexOf(rest)).toBeLessThan(order.indexOf(msg));
    }
    // Les columnes de quadres que toca un rectangle de límits (TileBounds de Mapbox).
    const columns = (id: string, z: number) => {
      const [west, , east] = map.getSource(id)!.bounds;
      const from = Math.floor(((west + 180) / 360) * 2 ** z), to = Math.ceil(((east + 180) / 360) * 2 ** z);
      return Array.from({ length: to - from }, (_, k) => from + k);
    };
    for (const z of [3, 4, 5]) {
      const all = [...columns('hd-x-src', z), ...columns('hd-msg-src', z), ...columns('east-hd-x-src', z)];
      expect(all).toEqual(Array.from({ length: 2 ** z }, (_, k) => k));
    }
    // De lluny, el nivell 2: les dues meitats fan tot el globus, i Meteosat va a sobre.
    expect([...columns('hd-x-src', 2), ...columns('east-hd-x-src', 2)]).toEqual([0, 1, 2, 3]);
  });

  it('l\'opacitat i la visibilitat van a totes dues', () => {
    add('airmassMsg', HIDDEN_OPACITY);
    expect(drawn(2)).toEqual([]);
    setHdRasterOpacity(real(), 'hd-x', 'airmassMsg', 1, true);
    expect(drawn(2)).toEqual(['wide-hd-x z3']);
    setHdRasterOpacity(real(), 'hd-x', 'airmassMsg', 0, false);
    expect(added().map((id) => [map.getLayer(id)!.paint['raster-opacity'], map.getLayer(id)!.layout.visibility])).toEqual([[0, 'none'], [0, 'none']]);
  });

  it('és carregada quan ho són totes dues fonts, i se\'n van juntes', () => {
    add('airmassMsg');
    expect(isHdRasterLoaded(real(), 'hd-x-src')).toBe(true);
    map.loading.add('wide-hd-x-src');
    expect(isHdRasterLoaded(real(), 'hd-x-src')).toBe(false);
    expect(hdRasterSourceOf('wide-hd-x-src')).toBe('hd-x-src');
    expect(hdRasterSourceOf('hd-x-src')).toBe('hd-x-src');
    removeHdRaster(real(), 'hd-x', 'hd-x-src');
    expect(added()).toEqual([]);
    expect(map.sources.size).toBe(0);
    expect(isHdRasterLoaded(real(), 'hd-x-src')).toBe(false);
  });
});
