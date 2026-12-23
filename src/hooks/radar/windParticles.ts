// src/hooks/radar/windParticles.ts
// Partícules del mapa de vent (pestanya Vent del radar): un llenç 2D per sobre del mapa de Mapbox on unes quantes
// centenars o milers de partícules es mouen amb el vent llegit (utils/windField.ts) i deixen un rastre curt.
//
// Com funciona (el mapa és un globus, així que no es pot passar de lat/lon a píxels amb una fórmula fixa):
// 1. En acabar cada moviment del mapa es calcula un «camp de pantalla»: un punt cada pocs px (fieldCellFor), amb el vent passat a
//    píxels per segon (direcció segons la projecció de la vista, velocitat segons particleScreenSpeed).
// 2. Cada fotograma (a FPS fotogrames per segon com a màxim) les partícules avancen pel camp i es dibuixa només el
//    tram nou de cadascuna; el rastre surt d'esvair el llenç una mica a cada fotograma. Redibuixar els rastres
//    sencers (10 trams per partícula) era massa car de pintar: 8 fotogrames per segon amb 3.600 partícules en una
//    pantalla d'ordinador, contra 60 així. Dos llenços que s'alternen eviten el vel que deixa l'esvaïment (frame()).
// 3. Mentre el mapa es mou, no hi ha partícules (el camp ja no val); tornen en parar-se.
// S'atura del tot amb la pestanya del navegador amagada, el mapa de vent tancat o «reduir el moviment» al sistema.
import type { Map } from 'mapbox-gl';
import { fieldCellFor, particleCountFor, particleScreenSpeed, sampleWind, type WindGrid } from '../../utils/windField';
import { isLightMap } from '../../utils/lightMap';

const FPS = 30;
// Quina part del rastre queda al cap d'un segon, i cada quant s'alternen els dos llenços.
const RETENTION_PER_S = 0.07;
const SWAP_S = 2;
const PARTICLE_COLOR = 'rgba(255,255,255,0.88)';
// Vida de cada partícula, en segons (no en fotogrames: en un mòbil lent vivirien massa i s'amuntegarien a les
// zones on el vent convergeix, com a línies blanques gruixudes).
const MIN_LIFE = 1.2;
const MAX_LIFE = 3.4;
const LINE_WIDTH = 1.15;
/** Píxels del llenç per píxel CSS, com a màxim; amb el mapa lleuger, 1: són dos llenços de tota la pantalla. */
const MAX_DPR = 2;

interface ScreenField {
  /** Distància entre punts (px CSS). */
  cell: number;
  cols: number;
  rows: number;
  vx: Float32Array;
  vy: Float32Array;
  ok: Uint8Array;
  /** Quina part de la Terra que es veu té vent llegit (0 a 1). */
  share: number;
}

export interface WindParticleStats {
  particles: number;
  fieldMs: number;
  fieldCells: number;
  frameMs: number;
  fps: number;
}

const wrapDelta = (d: number) => (d > 180 ? d - 360 : d < -180 ? d + 360 : d);

export class WindParticles {
  private readonly canvases: HTMLCanvasElement[];
  private readonly ctxs: CanvasRenderingContext2D[];
  private current = 0;
  private sinceSwap = 0;
  private readonly velocityOut = new Float32Array(2);
  private grid: WindGrid | null = null;
  // Factor de la velocitat a la pantalla (JET_PARTICLE_SPEED_SCALE amb el jet; 1, el vent de 10 m).
  private speedScale = 1;
  private field: ScreenField | null = null;
  private width = 0;
  private height = 0;
  private count = 0;
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private alive = new Uint8Array(0);
  private age = new Float32Array(0);
  private life = new Float32Array(0);
  private raf = 0;
  private last = 0;
  private moving = false;
  private active = false;
  private readonly maxDpr = isLightMap() ? 1 : MAX_DPR;
  private readonly motionQuery: MediaQueryList | null;
  readonly stats: WindParticleStats = { particles: 0, fieldMs: 0, fieldCells: 0, frameMs: 0, fps: 0 };
  private fpsWindow: number[] = [];

  constructor(private readonly map: Map) {
    this.canvases = [0, 1].map(() => {
      const canvas = document.createElement('canvas');
      canvas.className = 'meteoai-wind-particles';
      Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' });
      map.getCanvasContainer().appendChild(canvas);
      return canvas;
    });
    // Sense llenç 2D (un navegador molt antic): els colors es veuen igual, sense partícules.
    const ctxs = this.canvases.map((c) => c.getContext('2d'));
    this.ctxs = ctxs.every((c): c is CanvasRenderingContext2D => c !== null) ? ctxs : [];
    this.motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    map.on('movestart', this.onMoveStart);
    map.on('moveend', this.onMoveEnd);
    map.on('resize', this.onMoveEnd);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.motionQuery?.addEventListener?.('change', this.onVisibility);
    if (import.meta.env.DEV) {
      const w = window as unknown as { __meteoaiWind?: WindParticleStats; __meteoaiWindParticles?: WindParticles };
      w.__meteoaiWind = this.stats;
      w.__meteoaiWindParticles = this;
    }
  }

  setGrid(grid: WindGrid | null, speedScale = 1) {
    this.grid = grid;
    this.speedScale = speedScale;
    if (!this.moving) this.rebuild(false);
  }

  setActive(active: boolean) {
    this.active = active;
    this.updateLoop();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.map.off('movestart', this.onMoveStart);
    this.map.off('moveend', this.onMoveEnd);
    this.map.off('resize', this.onMoveEnd);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.motionQuery?.removeEventListener?.('change', this.onVisibility);
    this.canvases.forEach((c) => c.remove());
  }

  private readonly onMoveStart = () => {
    this.moving = true;
    this.updateLoop();
  };

  private readonly onMoveEnd = () => {
    this.moving = false;
    this.rebuild(true);
  };

  private readonly onVisibility = () => this.updateLoop();

  private get running() {
    return this.ctxs.length > 0 && this.active && !this.moving && !document.hidden && !this.motionQuery?.matches && this.field !== null;
  }

  private updateLoop() {
    if (this.running) {
      if (!this.raf) {
        this.last = 0;
        this.raf = requestAnimationFrame(this.tick);
      }
    } else {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.clear();
    }
  }

  private clear() {
    this.ctxs.forEach((ctx, i) => ctx.clearRect(0, 0, this.canvases[i].width, this.canvases[i].height));
  }

  /** Mida del llenç, camp de pantalla i (si cal) partícules noves. */
  private rebuild(reseed: boolean) {
    const container = this.map.getContainer();
    const w = container.clientWidth;
    const h = container.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    if (w !== this.width || h !== this.height || this.canvases[0].width !== Math.round(w * dpr)) {
      this.width = w;
      this.height = h;
      this.canvases.forEach((c) => {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      });
      reseed = true;
    }
    this.ctxs.forEach((ctx) => ctx.setTransform(dpr, 0, 0, dpr, 0, 0));
    this.clear();
    this.field = this.grid && w > 0 && h > 0 ? this.buildField(this.grid, w, h) : null;
    // Tantes com toca per la part que té vent. En allunyar el mapa (en passar al jet, per exemple), fins que arriba la
    // graella nova només n'hi ha al tros d'abans: totes hi naixien, amuntegades, i s'hi quedaven uns segons més. En
    // arribar, la part canvia i es tornen a repartir per tot arreu; amb una altra hora de la mateixa zona, no.
    const wanted = Math.round(particleCountFor(w, h) * (this.field?.share ?? 1));
    if (reseed || wanted !== this.count) this.seed(wanted);
    this.updateLoop();
  }

  private buildField(grid: WindGrid, w: number, h: number): ScreenField {
    const t0 = performance.now();
    const cell = fieldCellFor(w, h);
    const cols = Math.ceil(w / cell) + 1;
    const rows = Math.ceil(h / cell) + 1;
    const n = cols * rows;
    const lon = new Float64Array(n);
    const lat = new Float64Array(n);
    const ok = new Uint8Array(n);
    let onEarth = 0;
    let withWind = 0;
    const vx = new Float32Array(n);
    const vy = new Float32Array(n);
    // Punt de la Terra sota cada node. Fora del globus (l'espai, a zoom baix) el mapa torna el punt de l'horitzó:
    // tornar-lo a projectar no cau on érem, i el node queda fora.
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        const x = c * cell;
        const y = r * cell;
        const ll = this.map.unproject([x, y]);
        const back = this.map.project(ll);
        if (Math.abs(back.x - x) > 1.5 || Math.abs(back.y - y) > 1.5) continue;
        lon[k] = ll.lng;
        lat[k] = ll.lat;
        ok[k] = 1;
        onEarth++;
      }
    }
    const uv = new Float32Array(2);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        if (!ok[k]) continue;
        if (!sampleWind(grid, lon[k], lat[k], uv)) {
          ok[k] = 0;
          continue;
        }
        withWind++;
        // Com canvien lon i lat d'un píxel al del costat (diferències centrades, o d'un sol costat a les vores).
        const cl = c > 0 && ok[k - 1] ? k - 1 : k;
        const cr = c < cols - 1 && ok[k + 1] ? k + 1 : k;
        const ru = r > 0 && ok[k - cols] ? k - cols : k;
        const rd = r < rows - 1 && ok[k + cols] ? k + cols : k;
        const sx = ((cr - cl) || 1) * cell;
        const sy = (((rd - ru) / cols) || 1) * cell;
        const a = wrapDelta(lon[cr] - lon[cl]) / sx; // dlon/dx
        const b = wrapDelta(lon[rd] - lon[ru]) / sy; // dlon/dy
        const cc = (lat[cr] - lat[cl]) / sx; // dlat/dx
        const d = (lat[rd] - lat[ru]) / sy; // dlat/dy
        const det = a * d - b * cc;
        if (!det) continue;
        // Desplaçament en graus cap on bufa (l'est s'escurça amb la latitud) passat a píxels: J⁻¹ · (dlon, dlat).
        const dLon = uv[0] / Math.max(0.05, Math.cos((lat[k] * Math.PI) / 180));
        const dLat = uv[1];
        const px = (d * dLon - b * dLat) / det;
        const py = (-cc * dLon + a * dLat) / det;
        const norm = Math.hypot(px, py);
        if (!norm) continue;
        const speed = particleScreenSpeed(Math.hypot(uv[0], uv[1]) * this.speedScale);
        vx[k] = (px / norm) * speed;
        vy[k] = (py / norm) * speed;
      }
    }
    this.stats.fieldMs = Math.round((performance.now() - t0) * 10) / 10;
    this.stats.fieldCells = n;
    return { cell, cols, rows, vx, vy, ok, share: onEarth ? withWind / onEarth : 0 };
  }

  private seed(count: number) {
    this.count = count;
    this.px = new Float32Array(count);
    this.py = new Float32Array(count);
    this.alive = new Uint8Array(count);
    this.age = new Float32Array(count);
    this.life = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.spawn(i);
      // Edats repartides: si no, totes renaixerien alhora.
      this.age[i] = Math.random() * this.life[i];
    }
    this.stats.particles = count;
  }

  private spawn(i: number) {
    const f = this.field;
    this.life[i] = MIN_LIFE + Math.random() * (MAX_LIFE - MIN_LIFE);
    this.age[i] = 0;
    this.alive[i] = 0;
    if (!f) return;
    for (let attempt = 0; attempt < 8; attempt++) {
      const x = Math.random() * this.width;
      const y = Math.random() * this.height;
      const k = Math.round(y / f.cell) * f.cols + Math.round(x / f.cell);
      if (!f.ok[k]) continue;
      this.px[i] = x;
      this.py[i] = y;
      this.alive[i] = 1;
      return;
    }
  }

  /** Vent de pantalla (px/s) en un punt, interpolat entre els quatre nodes del voltant; false si algun és fora. */
  private velocity(x: number, y: number, out: Float32Array): boolean {
    const f = this.field!;
    const fx = x / f.cell;
    const fy = y / f.cell;
    const c = Math.floor(fx);
    const r = Math.floor(fy);
    if (c < 0 || r < 0 || c >= f.cols - 1 || r >= f.rows - 1) return false;
    const k = r * f.cols + c;
    const k2 = k + f.cols;
    if (!(f.ok[k] && f.ok[k + 1] && f.ok[k2] && f.ok[k2 + 1])) return false;
    const tx = fx - c;
    const ty = fy - r;
    const a = 1 - tx;
    const b = 1 - ty;
    out[0] = (f.vx[k] * a + f.vx[k + 1] * tx) * b + (f.vx[k2] * a + f.vx[k2 + 1] * tx) * ty;
    out[1] = (f.vy[k] * a + f.vy[k + 1] * tx) * b + (f.vy[k2] * a + f.vy[k2 + 1] * tx) * ty;
    return true;
  }

  private readonly tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.last && now - this.last < 1000 / FPS - 2) return;
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / FPS;
    this.last = now;
    const t0 = performance.now();
    this.frame(dt);
    const spent = performance.now() - t0;
    this.stats.frameMs = Math.round((this.stats.frameMs * 0.9 + spent * 0.1) * 100) / 100;
    this.fpsWindow.push(now);
    while (this.fpsWindow.length && now - this.fpsWindow[0] > 1000) this.fpsWindow.shift();
    this.stats.fps = this.fpsWindow.length;
  };

  /**
   * Un fotograma: els dos llenços s'esvaeixen una mica (el rastre), les partícules avancen i es dibuixa només el
   * tram nou de cadascuna. Esvair multiplicant l'opacitat no arriba mai a zero (en 8 bits es queda a 4–6 de 255) i
   * deixaria un vel blanc: per això el llenç que fa SWAP_S segons que no rep trams nous s'esborra del tot i passa a
   * rebre'ls ell, mentre l'altre només s'esvaeix.
   */
  private frame(dt: number) {
    const fade = Math.pow(RETENTION_PER_S, dt);
    this.sinceSwap += dt;
    if (this.sinceSwap >= SWAP_S) {
      this.sinceSwap = 0;
      this.current = 1 - this.current;
      const fresh = this.ctxs[this.current];
      fresh.clearRect(0, 0, this.width, this.height);
    }
    const draw = this.ctxs[this.current];
    const fading = this.ctxs[1 - this.current];
    for (const ctx of [draw, fading]) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = `rgba(0,0,0,${fade.toFixed(4)})`;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.globalCompositeOperation = 'source-over';
    }

    draw.lineWidth = LINE_WIDTH;
    draw.lineCap = 'butt';
    draw.strokeStyle = PARTICLE_COLOR;
    draw.beginPath();
    const v = this.velocityOut;
    for (let i = 0; i < this.count; i++) {
      this.age[i] += dt;
      if (!this.alive[i] || this.age[i] > this.life[i]) {
        this.spawn(i);
        continue;
      }
      const x = this.px[i];
      const y = this.py[i];
      if (!this.velocity(x, y, v)) {
        this.spawn(i);
        continue;
      }
      const nx = x + v[0] * dt;
      const ny = y + v[1] * dt;
      draw.moveTo(x, y);
      draw.lineTo(nx, ny);
      this.px[i] = nx;
      this.py[i] = ny;
    }
    draw.stroke();
  }
}
