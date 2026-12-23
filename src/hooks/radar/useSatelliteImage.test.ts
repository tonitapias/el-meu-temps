// src/hooks/radar/useSatelliteImage.test.ts
// Les capes de les últimes 24 h amb un mapa fals: quina es veu, quan se substitueix i quines es treuen.
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Map as MapboxMap } from 'mapbox-gl';
import { Z_LAYERS } from '../../utils/radarPhysics';
import type { SatelliteTrack } from '../../utils/satelliteHistory';
import { useSatelliteImage } from './useSatelliteImage';

const H = 3600;
const T = 1_798_000_000 - (1_798_000_000 % H);
const IR: SatelliteTrack = { agency: 'meteosat', variant: 'mtg', latest: T };
const COLOUR: SatelliteTrack = { agency: 'meteosat', variant: 'mtgColour', latest: T };
const AIRMASS: SatelliteTrack = { agency: 'airmass', variant: 'airmassMsg', latest: T };
const NONE: number[] = [];

class FakeMap {
  layers: Array<{ id: string; paint: Record<string, unknown>; before?: string }> = [Z_LAYERS.PIS_4_FILTER, Z_LAYERS.PIS_4B_OUTLINES, Z_LAYERS.PIS_5_HIGH_ATMOS].map((id) => ({ id, paint: {} }));
  sources = new Map<string, { tiles: string[] }>();
  handlers: Record<string, Array<(e?: unknown) => void>> = {};
  loading = new Set<string>();
  on(ev: string, cb: (e?: unknown) => void) { (this.handlers[ev] ||= []).push(cb); }
  off(ev: string, cb: (e?: unknown) => void) { this.handlers[ev] = (this.handlers[ev] || []).filter((h) => h !== cb); }
  emit(ev: string, e?: unknown) { [...(this.handlers[ev] || [])].forEach((h) => h(e)); }
  addSource(id: string, s: { tiles: string[] }) { this.sources.set(id, s); this.loading.add(id); }
  getSource(id: string) { return this.sources.get(id); }
  removeSource(id: string) { this.sources.delete(id); }
  isSourceLoaded(id: string) { return !this.loading.has(id); }
  addLayer(l: { id: string; paint: Record<string, unknown> }, before?: string) { this.layers.push({ id: l.id, paint: { ...l.paint }, before }); }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
  setPaintProperty(id: string, k: string, v: unknown) { this.getLayer(id)!.paint[k] = v; }
}

let map: FakeMap;
let styleReadyRef: { current: boolean };
const images = () => map.layers.filter((l) => l.id.startsWith('hd-image-')).map((l) => Number(l.id.split('-').pop()));
const visible = () => map.layers.filter((l) => l.id.startsWith('hd-image-') && Number((l.paint['raster-opacity'] as unknown[])[4]) > 0.1).map((l) => Number(l.id.split('-').pop()));
/** Arriben les tessel·les d'una imatge. */
const load = (sec: number) => act(() => {
  const id = [...map.sources.keys()].find((k) => k.endsWith(`-${sec}-src`))!;
  map.loading.delete(id);
  map.emit('sourcedata', { sourceId: id, tile: {} });
});

interface Props { enabled?: boolean; track?: SatelliteTrack | null; atSec?: number | null; prefetchSecs?: number[]; webglKey?: number }
const setup = (initial: Props = {}) => {
  const mapRef = { current: map as unknown as MapboxMap };
  return renderHook(({ enabled = true, track = IR, atSec = T, prefetchSecs = NONE, webglKey = 0 }: Props) =>
    useSatelliteImage({ mapRef, styleReadyRef, webglKey, enabled, track, atSec, prefetchSecs }), { initialProps: initial });
};

describe('useSatelliteImage', () => {
  beforeEach(() => { map = new FakeMap(); styleReadyRef = { current: true }; });

  it('la primera imatge no es veu fins que totes les tessel·les hi són', () => {
    const { result } = setup();
    expect(images()).toEqual([T]);
    expect(visible()).toEqual([]);
    expect(result.current).toEqual({ state: 'loading', shownSec: null });
    load(T);
    expect(visible()).toEqual([T]);
    expect(result.current).toEqual({ state: 'ready', shownSec: T });
    expect([...map.sources.values()][0].tiles[0]).toContain(`/hd/mtg/v1/${T}/{z}/{x}/{y}.png`);
  });

  it('una font que diu que és carregada sense haver demanat cap tessel·la encara no val; amb el mapa en repòs, sí', () => {
    const { result } = setup();
    act(() => { map.loading.clear(); map.emit('sourcedata', { sourceId: [...map.sources.keys()][0] }); });
    expect(result.current.state).toBe('loading');
    act(() => map.emit('idle'));
    expect(result.current).toEqual({ state: 'ready', shownSec: T });
  });

  it('en canviar d\'hora es continua veient l\'anterior fins que la nova és a punt, i llavors se\'n va', () => {
    const { result, rerender } = setup();
    load(T);
    rerender({ atSec: T - H });
    expect(visible()).toEqual([T]);
    expect(result.current).toEqual({ state: 'loading', shownSec: T });
    load(T - H);
    expect(visible()).toEqual([T - H]);
    expect(images()).toEqual([T - H]);
    expect(map.sources.size).toBe(1);
    expect(result.current).toEqual({ state: 'ready', shownSec: T - H });
  });

  it('les hores per on es passa es deixen de baixar', () => {
    const { rerender } = setup();
    load(T);
    rerender({ atSec: T - H });
    rerender({ atSec: T - 2 * H });
    expect(images().sort()).toEqual([T - 2 * H, T]);
  });

  it('per avançat, només un cop es veu la que toca; en aturar-se, fora', () => {
    const { rerender } = setup();
    load(T);
    const prefetchSecs = [T - 4 * H, T - 3 * H];
    rerender({ atSec: T - 5 * H, prefetchSecs });
    expect(images().sort()).toEqual([T - 5 * H, T]);
    load(T - 5 * H);
    expect(images().sort()).toEqual([T - 5 * H, ...prefetchSecs]);
    expect(visible()).toEqual([T - 5 * H]);
    rerender({ atSec: T - 5 * H, prefetchSecs: NONE });
    expect(images()).toEqual([T - 5 * H]);
  });

  it('l\'infraroig va sota l\'ombra de la nit; el color, a sobre, i les Masses d\'aire, sota les fronteres', () => {
    const before = () => map.layers.filter((l) => l.id.startsWith('hd-image-')).pop()!.before;
    const { rerender } = setup();
    expect(before()).toBe(Z_LAYERS.PIS_4_FILTER);
    rerender({ track: COLOUR });
    expect(before()).toBe(Z_LAYERS.PIS_5_HIGH_ATMOS);
    rerender({ track: AIRMASS });
    expect(before()).toBe(Z_LAYERS.PIS_4B_OUTLINES);
  });

  it('amb el mapa allunyat, les Masses d\'aire són a punt quan arriben els quadres de la vista allunyada', () => {
    const { result, rerender } = setup({ track: AIRMASS });
    const wide = `wide-hd-image-airmass-airmassMsg-${T}`;
    expect(map.getLayer(wide)).toBeTruthy();
    // La font normal no demana res en aquest zoom: Mapbox la dona per carregada.
    act(() => { map.loading.delete(`hd-image-airmass-airmassMsg-${T}-src`); map.emit('sourcedata', { sourceId: `hd-image-airmass-airmassMsg-${T}-src` }); });
    expect(result.current.state).toBe('loading');
    act(() => { map.loading.delete(`${wide}-src`); map.emit('sourcedata', { sourceId: `${wide}-src`, tile: {} }); });
    expect(result.current).toEqual({ state: 'ready', shownSec: T });
    rerender({ enabled: false });
    expect(map.getLayer(wide)).toBeUndefined();
    expect(map.sources.size).toBe(0);
  });

  it('en canviar de tipus d\'imatge, la d\'abans fa de pont', () => {
    const { rerender } = setup();
    load(T);
    rerender({ track: COLOUR });
    expect(images()).toHaveLength(2);
    expect(visible()).toHaveLength(1);
  });

  it('en tornar a les 2 h no en queda cap', () => {
    const { result, rerender } = setup();
    load(T);
    rerender({ enabled: false });
    expect(images()).toEqual([]);
    expect(map.sources.size).toBe(0);
    expect(result.current).toEqual({ state: 'off', shownSec: null });
  });

  it('amb un mapa que encara es carrega, les posa quan és a punt', () => {
    styleReadyRef.current = false;
    setup();
    expect(images()).toEqual([]);
    styleReadyRef.current = true;
    act(() => map.emit('load'));
    expect(images()).toEqual([T]);
  });

  it('sense saber quina és l\'última imatge, res', () => {
    const { result } = setup({ track: null, atSec: null });
    expect(images()).toEqual([]);
    expect(result.current.state).toBe('off');
  });
});
