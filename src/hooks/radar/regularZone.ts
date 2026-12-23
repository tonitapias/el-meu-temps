// src/hooks/radar/regularZone.ts
// Lectura d'una zona d'un fitxer .om de graella regular (lat/lon), també quan creua la línia de canvi de data. Els
// models globals hi van de -180° a 179,75°: una vista de Nova Zelanda o de Fiji (de 160° a 200°, com la dona el mapa)
// són dues bandes, una a cada punta del fitxer. Es llegeixen per separat i es cusen en una sola graella que continua
// comptant més enllà dels 180°. Ho fan servir el vent (useWindField) i les capes de l'ECMWF (ecmwfGridReader).
import type { Bounds } from '../../utils/isobars';

type OmLib = typeof import('./openMeteoLayerLib');
type OmReader = ReturnType<OmLib['getProtocolInstance']>['omFileReader'];
export interface RegularGrid { type: 'regular'; nx: number; ny: number; latMin: number; lonMin: number; dx: number; dy: number }

export interface RegularZone {
  values: Float32Array;
  /** Direcció d'on ve el vent (graus): només en llegir una component del vent. */
  directions?: Float32Array;
  nx: number;
  ny: number;
  /** Longitud i latitud del primer punt (columna 0, fila 0, al sud-oest). La longitud pot ser de més enllà de ±180. */
  lon0: number;
  lat0: number;
  dx: number;
  dy: number;
}

interface Range { start: number; end: number }

/** La graella dona la volta al món: després de l'última columna ve la primera. */
const wrapsWorld = (g: RegularGrid) => Math.abs(g.nx * g.dx - 360) < g.dx / 2;

/**
 * Trossos de columnes del fitxer que cal llegir, d'oest a est, per a una zona que surt per una de les puntes d'una
 * graella que dona la volta al món; null si no en surt (o si el model no la dona): llavors n'hi ha prou amb una lectura.
 * `first` és la columna de la primera, comptant des de lonMin sense donar la volta. Amb el món sencer, `closes`: al
 * final s'hi repeteix la primera columna, perquè no quedi una ratlla buida entre l'última i els 180°.
 */
export function wrappedColumns(grid: RegularGrid, west: number, east: number): { first: number; parts: Range[]; closes: boolean } | null {
  const { nx, dx, lonMin } = grid;
  if (!wrapsWorld(grid) || (west >= lonMin && east <= lonMin + (nx - 1) * dx)) return null;
  // Una cel·la de marge a cada costat, com la biblioteca (getRanges).
  let first = Math.floor((west - lonMin) / dx) - 1;
  let count = Math.ceil((east - lonMin) / dx) + 1 - first;
  const closes = count > nx;
  if (closes) {
    first = Math.floor((west - lonMin) / dx);
    count = nx;
  }
  const parts: Range[] = [];
  for (let c = first; c < first + count;) {
    const start = ((c % nx) + nx) % nx;
    const end = Math.min(nx, start + first + count - c);
    parts.push({ start, end });
    c += end - start;
  }
  return { first, parts, closes };
}

/** Llegeix una variable d'una zona (graus; oest i est poden ser de més enllà de ±180). */
export async function readRegularZone(
  om: OmLib,
  reader: OmReader,
  grid: RegularGrid,
  url: string,
  variable: string,
  [west, south, east, north]: Bounds,
  signal?: AbortSignal
): Promise<RegularZone> {
  const rangesOf = (w: number, e: number) => om.getRanges(grid as unknown as Parameters<OmLib['getRanges']>[0], [w, south, e, north]);
  const wrapped = wrappedColumns(grid, west, east);
  const [rows, cols] = wrapped ? rangesOf(-180, 180) : rangesOf(west, east);
  const parts: Range[] = wrapped ? wrapped.parts : [cols];
  const ny = rows.end - rows.start;
  const read = await Promise.all(parts.map(async (part) => {
    const { values, directions } = await reader.readVariable(url, variable, [rows, part], signal);
    if (!values) throw new Error('sense valors');
    const size = (part.end - part.start) * ny;
    if (values.length !== size || (directions && directions.length !== size)) {
      throw new Error(`mida inesperada: ${values.length} ≠ ${part.end - part.start}×${ny}`);
    }
    return { values, directions };
  }));

  const closing = wrapped?.closes ? 1 : 0;
  const nx = parts.reduce((sum, p) => sum + p.end - p.start, 0) + closing;
  const geometry = {
    nx,
    ny,
    lon0: grid.lonMin + (wrapped ? wrapped.first : cols.start) * grid.dx,
    lat0: grid.latMin + rows.start * grid.dy,
    dx: grid.dx,
    dy: grid.dy
  };
  const join = (pick: (r: (typeof read)[number]) => ArrayLike<number>): Float32Array => {
    const out = new Float32Array(nx * ny);
    let at = 0;
    read.forEach((r, i) => {
      const from = pick(r);
      const width = parts[i].end - parts[i].start;
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < width; x++) out[y * nx + at + x] = from[y * width + x];
      }
      at += width;
    });
    if (closing) for (let y = 0; y < ny; y++) out[y * nx + nx - 1] = out[y * nx];
    return out;
  };
  const one = !wrapped ? read[0] : null;
  const hasDirections = read.every((r) => !!r.directions);
  return {
    ...geometry,
    values: one ? (one.values as Float32Array) : join((r) => r.values),
    ...(hasDirections ? { directions: one ? (one.directions as Float32Array) : join((r) => r.directions as ArrayLike<number>) } : {})
  };
}
