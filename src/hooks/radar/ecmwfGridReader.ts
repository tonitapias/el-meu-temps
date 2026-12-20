// src/hooks/radar/ecmwfGridReader.ts
// Lector dels fitxers .om de l'ECMWF de 0,25° per a les capes que en llegeixen una zona i la calculen elles mateixes:
// les isobares (useIsobars) i els nuclis freds de la temperatura a 500 hPa (useColdCores). Una sola vegada per pàgina,
// amb la mateixa instància (i memòria de blocs) que fan servir la temperatura i el vent: llegir la mateixa zona del
// mateix fitxer no torna a baixar res.
import { ISOBAR_DOMAIN } from '../../utils/isobars';

export type OmLib = typeof import('./openMeteoLayerLib');
export type OmReader = ReturnType<OmLib['getProtocolInstance']>['omFileReader'];
export interface RegularGrid { type: 'regular'; nx: number; ny: number; latMin: number; lonMin: number; dx: number; dy: number }
export interface EcmwfGridReader { om: OmLib; reader: OmReader; grid: RegularGrid }

let readerPromise: Promise<EcmwfGridReader> | null = null;

export const loadEcmwfGridReader = (): Promise<EcmwfGridReader> => {
  if (!readerPromise) {
    readerPromise = import('./openMeteoLayerLib').then((om) => {
      const grid = om.domainOptions.find((d) => d.value === ISOBAR_DOMAIN)?.grid as Partial<RegularGrid> | undefined;
      if (!grid || grid.type !== 'regular' || !grid.nx || !grid.ny || grid.latMin === undefined || grid.lonMin === undefined || !grid.dx || !grid.dy) {
        throw new Error(`${ISOBAR_DOMAIN}: graella desconeguda`);
      }
      const { omFileReader } = om.getProtocolInstance(om.appOmProtocolSettings);
      return { om, reader: omFileReader, grid: grid as RegularGrid };
    });
    readerPromise.catch(() => { readerPromise = null; });
  }
  return readerPromise;
};

/** Llegeix una variable d'una zona (graus) i la torna com a graella: columna 0, fila 0 al sud-oest. */
export async function readEcmwfZone(
  { om, reader, grid }: EcmwfGridReader,
  url: string,
  variable: string,
  bounds: [number, number, number, number],
  signal: AbortSignal
): Promise<{ values: Float32Array; nx: number; ny: number; lon0: number; lat0: number; dx: number; dy: number }> {
  const ranges = om.getRanges(grid as unknown as Parameters<OmLib['getRanges']>[0], bounds);
  const [rows, cols] = ranges;
  const { values } = await reader.readVariable(url, variable, ranges, signal);
  if (!values) throw new Error('sense valors');
  const nx = cols.end - cols.start;
  const ny = rows.end - rows.start;
  if (values.length !== nx * ny) throw new Error(`mida inesperada: ${values.length} ≠ ${nx}×${ny}`);
  return {
    values,
    nx,
    ny,
    lon0: grid.lonMin + cols.start * grid.dx,
    lat0: grid.latMin + rows.start * grid.dy,
    dx: grid.dx,
    dy: grid.dy
  };
}
