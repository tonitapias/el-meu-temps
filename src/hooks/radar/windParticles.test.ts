import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Map } from 'mapbox-gl';
import { WindParticles } from './windParticles';
import { particleCountFor, type WindGrid } from '../../utils/windField';

const W = 800;
const H = 600;

// Mapa pla de mentida: 0,1° per píxel, amb el centre a (0, 0). Es pot allunyar canviant els graus per píxel.
class FakeMap {
  degPerPx = 0.1;
  /** Píxels de la dreta que són fora de la Terra (l'espai, al voltant del globus). */
  spaceFrom = Infinity;
  handlers: Record<string, () => void> = {};
  private canvasContainer = document.createElement('div');
  getContainer = () => ({ clientWidth: W, clientHeight: H });
  getCanvasContainer = () => this.canvasContainer;
  on = (event: string, fn: () => void) => { this.handlers[event] = fn; };
  off = () => {};
  unproject = ([x, y]: [number, number]) => ({ lng: (Math.min(x, this.spaceFrom) - W / 2) * this.degPerPx, lat: (H / 2 - y) * this.degPerPx });
  project = ({ lng, lat }: { lng: number; lat: number }) => ({ x: lng / this.degPerPx + W / 2, y: H / 2 - lat / this.degPerPx });
}

/** Vent de l'oest a 10 m/s de -half a half graus. */
const grid = (halfLon: number, halfLat = halfLon): WindGrid => ({
  nx: 3, ny: 3, lon0: -halfLon, lat0: -halfLat, dx: halfLon, dy: halfLat, u: new Float32Array(9).fill(10), v: new Float32Array(9)
});

interface Inside { px: Float32Array; py: Float32Array; alive: Uint8Array }
const placed = (p: WindParticles) => {
  const { px, py, alive } = p as unknown as Inside;
  return Array.from(px, (x, i) => ({ x, y: py[i], alive: alive[i] === 1 })).filter((q) => q.alive);
};
// El rectangle central on hi ha vent mentre no arriba la graella nova: de 300 a 500 px i de 225 a 375 px.
const inPatch = (q: { x: number; y: number }) => q.x >= 292 && q.x <= 508 && q.y >= 217 && q.y <= 383;

let map: FakeMap;
let particles: WindParticles;
beforeEach(() => {
  // jsdom no té llenç 2D: les posicions es calculen igual.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  map = new FakeMap();
  particles = new WindParticles(map as unknown as Map);
});
afterEach(() => {
  particles.destroy();
  vi.restoreAllMocks();
});

describe('partícules en canviar la zona amb vent', () => {
  const full = particleCountFor(W, H);

  it('amb vent a tota la vista, les que toquen per la mida de la pantalla', () => {
    particles.setGrid(grid(60));
    expect(particles.stats.particles).toBe(full);
  });

  it("en allunyar el mapa, al tros que encara té vent n'hi ha tan espesses com sempre, no totes", () => {
    particles.setGrid(grid(40, 30));
    map.degPerPx = 0.4;
    map.handlers.moveend();
    // Un quart de l'amplada per un quart de l'alçada: una setzena part.
    expect(particles.stats.particles).toBeGreaterThan(full / 22);
    expect(particles.stats.particles).toBeLessThan(full / 12);
  });

  it('quan arriba la graella nova es reparteixen per tot arreu, sense quedar-se amuntegades on eren', () => {
    particles.setGrid(grid(40, 30));
    map.degPerPx = 0.4;
    map.handlers.moveend();
    particles.setGrid(grid(170, 130));
    const all = placed(particles);
    expect(all.length).toBe(full);
    // El rectangle central fa un 7 % de la pantalla (amb el marge d'una cel·la): abans hi eren totes.
    const share = all.filter(inPatch).length / all.length;
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.13);
  });

  it("una altra hora de la mateixa zona no les mou de lloc", () => {
    particles.setGrid(grid(60));
    const before = placed(particles);
    particles.setGrid({ ...grid(60), u: new Float32Array(9).fill(20) });
    expect(placed(particles)).toEqual(before);
  });

  it("l'espai del voltant del globus no compta: les mateixes partícules, damunt de la Terra", () => {
    map.spaceFrom = W / 2;
    particles.setGrid(grid(60));
    expect(particles.stats.particles).toBe(full);
    expect(Math.max(...placed(particles).map((q) => q.x))).toBeLessThanOrEqual(W / 2 + 8);
  });
});
