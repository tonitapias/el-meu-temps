// src/utils/tileSeams.test.ts
import { describe, it, expect } from 'vitest';
import { fixTileSeams } from './tileSeams';
import bundle from '../../node_modules/mapbox-gl/dist/mapbox-gl.js?raw';

// Com el Painter de Mapbox: la malla del globus es queda a la tessel·la, i la fa servir encara que el mapa ja sigui pla.
class FakePainter {
  transform = { projection: { name: 'globe' } };
  getMercatorTileBoundsBuffers() { return 'quadrat exacte'; }
  getTileBoundsBuffers(tile: { mesh?: string }) {
    if (!tile.mesh && this.transform.projection.name !== 'mercator') tile.mesh = 'malla que sobresurt';
    return tile.mesh ?? this.getMercatorTileBoundsBuffers();
  }
}

describe('fixTileSeams', () => {
  it('una tessel·la que ve del globus es dibuixa exacta al mapa pla, i amb la malla si s\'hi torna', () => {
    const painter = new FakePainter();
    const tile = {};
    expect(fixTileSeams({ painter })).toBe(true);

    expect(painter.getTileBoundsBuffers(tile)).toBe('malla que sobresurt');
    painter.transform.projection = { name: 'mercator' };
    expect(painter.getTileBoundsBuffers(tile)).toBe('quadrat exacte');
    painter.transform.projection = { name: 'globe' };
    expect(painter.getTileBoundsBuffers(tile)).toBe('malla que sobresurt');
  });

  it('sense els mètodes interns de Mapbox no toca res', () => {
    expect(fixTileSeams({})).toBe(false);
    const painter = { getTileBoundsBuffers: () => 'original' };
    expect(fixTileSeams({ painter })).toBe(false);
    expect(painter.getTileBoundsBuffers()).toBe('original');
  });

  // En actualitzar mapbox-gl: si els noms canvien, la correcció deixa d'actuar sense cap error i els talls tornen.
  it('la versió de mapbox-gl instal·lada encara té aquests mètodes', () => {
    for (const name of ['getTileBoundsBuffers(', 'getMercatorTileBoundsBuffers(', '.projection.name', 'this.painter=']) {
      expect(bundle.includes(name), name).toBe(true);
    }
  });
});
