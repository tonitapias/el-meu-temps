// src/utils/tileSeams.ts
// Talls de quadrícula al mapa: una ratlla recta a cada junta de tessel·les, a les capes amb transparència (núvols, pluja,
// colors del vent), després d'allunyar el mapa i tornar-lo a acostar.
//
// Per sota del zoom 6 el mapa és un globus, i Mapbox hi dibuixa cada tessel·la amb una malla que sobresurt 1/1024 per
// costat, perquè entre dues no quedi cap escletxa. En tornar a mapa pla no la llença: les dues tessel·les se superposen
// uns píxels (3 a z7, 6 a z8, en una pantalla a 1,5x) i allà la transparència s'aplica dues vegades. Mesurat el 23/12/2026
// amb els núvols de Meteosat, a z7,3: brillantor 150 a la junta i 107-113 als costats. La 3.37.1, l'última versió, també
// ho fa.
//
// Al mapa pla, la forma bona és sempre el quadrat exacte de la tessel·la, que Mapbox ja té per a les que no han passat mai
// pel globus. Són mètodes interns: si una versió nova els canvia de nom, no es toca res (el test ho avisa).

interface PainterInternals {
  transform: { projection: { name: string } };
  getTileBoundsBuffers: (tile: unknown) => unknown;
  getMercatorTileBoundsBuffers: () => unknown;
}

/** Al mapa pla, cada tessel·la es dibuixa sense sobresortir. Diu si s'ha pogut aplicar. */
export function fixTileSeams(map: object): boolean {
  const painter = (map as { painter?: Partial<PainterInternals> }).painter;
  const original = painter?.getTileBoundsBuffers;
  if (!painter || typeof original !== 'function' || typeof painter.getMercatorTileBoundsBuffers !== 'function') return false;

  painter.getTileBoundsBuffers = function (this: PainterInternals, tile: unknown) {
    return this.transform.projection.name === 'mercator' ? this.getMercatorTileBoundsBuffers() : original.call(this, tile);
  };
  return true;
}
