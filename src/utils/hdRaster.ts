// src/utils/hdRaster.ts
// La font, la pintura i el lloc al mapa d'una imatge de satèl·lit (Meteosat, GOES, Himawari o Masses d'aire): les mateixes per a
// l'animació del radar (useRadarAnimation) i per a les últimes 24 hores (useSatelliteImage).
import type { ExpressionSpecification, Map, RasterLayerSpecification, RasterSourceSpecification } from 'mapbox-gl';
import {
  getAirmassOpacityExp, getHdColourOpacityExp, getSatOpacityExp, HD_BOUNDS, HD_VARIANTS, hdRoute, Z_LAYERS,
  type HdAgency, type HdVariant
} from './radarPhysics';

/** Opacitat d'una capa precarregada: amb 0, Mapbox no en demana les tessel·les. */
export const HIDDEN_OPACITY = 0.000001;

/** GeoColour i Airmass són imatges opaques: opacitat pròpia (vegeu radarPhysics). */
export const hdVariantOpacity = (variant: HdVariant, baseOp: number) => {
  if (variant === 'airmassMsg' || variant === 'airmassRing' || variant === 'airmassRest') return getAirmassOpacityExp(baseOp);
  return HD_VARIANTS[variant].colour ? getHdColourOpacityExp(baseOp) : getSatOpacityExp(baseOp);
};

/** `base`: l'adreça del servidor de satèl·lit que respon (satProxyBase). */
const hdRasterSource = (base: string, variant: HdVariant, agency: HdAgency | 'airmass', slot: number): RasterSourceSpecification => {
  const cfg = HD_VARIANTS[variant];
  return {
    type: 'raster',
    tiles: [`${base}/${hdRoute(variant, agency)}/${slot}/{z}/{x}/{y}.png`],
    tileSize: cfg.tileSize ?? 512,
    bounds: cfg.bounds ?? (agency === 'airmass' ? undefined : HD_BOUNDS[agency]),
    minzoom: cfg.minzoom ?? 2,
    maxzoom: cfg.maxzoom ?? 8
  };
};

const hdRasterPaint = (variant: HdVariant, baseOp: number): NonNullable<RasterLayerSpecification['paint']> => {
  const cfg = HD_VARIANTS[variant];
  return {
    'raster-opacity': hdVariantOpacity(variant, baseOp),
    'raster-opacity-transition': { duration: 0, delay: 0 },
    'raster-saturation': cfg.saturation,
    'raster-contrast': cfg.contrast,
    'raster-brightness-min': cfg.brightnessMin,
    'raster-fade-duration': 0
  };
};

/** La capa per sota de la qual va: les Masses d'aire, sota les línies de costa i fronteres; el mosaic que les envolta, a sota. */
const hdRasterBefore = (map: Pick<Map, 'getLayer'>, variant: HdVariant, agency: HdAgency | 'airmass'): string =>
  variant === 'airmassRest' ? Z_LAYERS.PIS_4A_AIRMASS_REST
    : agency === 'airmass' && map.getLayer(Z_LAYERS.PIS_4B_OUTLINES) ? Z_LAYERS.PIS_4B_OUTLINES
    : HD_VARIANTS[variant].colour ? Z_LAYERS.PIS_5_HIGH_ATMOS : Z_LAYERS.PIS_4_FILTER;

// --- IMATGES AMB MÉS D'UNA CAPA ---
/** Una capa de més d'una imatge: el que canvia respecte de la principal. Els seus ids porten el prefix davant. */
interface ExtraPart {
  prefix: string;
  source: Partial<RasterSourceSpecification>;
  maxzoom?: number;
  opacity: (variant: HdVariant, baseOp: number) => ExpressionSpecification;
}

const WIDE_ZOOM = 2.5;
const WIDE_END_ZOOM = 3;

const wideOpacity = (variant: HdVariant, baseOp: number): ExpressionSpecification => {
  // El valor de la capa normal al zoom 2 (el primer de la seva interpolació).
  const atWide = hdVariantOpacity(variant, baseOp)[4] as number;
  return ['interpolate', ['linear'], ['zoom'], WIDE_ZOOM, atWide, WIDE_END_ZOOM, HIDDEN_OPACITY];
};

const EXTRA_PARTS: Partial<Record<HdVariant, readonly ExtraPart[]>> = {
  // La vista allunyada. Mapbox arrodoneix el zoom per triar el nivell dels quadres: per sota de 2,5 demana el 2, i una imatge que
  // comença al 3 desapareix. Aquesta capa fa servir els mateixos quadres del 3 (amb tileSize 256, Mapbox puja un nivell) i només
  // existeix per al mapa per sota del zoom 3; entre 2,5 i 3 s'esvaeix sobre la normal, i cap de les dues deixa un forat mentre
  // l'altra carrega.
  airmassMsg: [{ prefix: 'wide-', source: { tileSize: 256, maxzoom: 3 }, maxzoom: WIDE_END_ZOOM, opacity: wideOpacity }],
  // El mosaic a l'est de la zona de MSG: una font només pot tenir un rectangle de límits.
  airmassRest: [{ prefix: 'east-', source: { bounds: [45.1, -66.4, 180, 66.4] }, opacity: hdVariantOpacity }]
};
const PREFIXES = Object.values(EXTRA_PARTS).flat().map((part) => part.prefix);

export interface HdRaster { layerId: string; sourceId: string; variant: HdVariant }

/** Posa una imatge al mapa. `base`: l'adreça del servidor de satèl·lit que respon (satProxyBase). */
export function addHdRaster(map: Map, { layerId, sourceId, variant }: HdRaster, agency: HdAgency | 'airmass', slot: number, base: string, opacity: number) {
  const source = hdRasterSource(base, variant, agency, slot);
  const paint = hdRasterPaint(variant, opacity);
  const before = hdRasterBefore(map, variant, agency);
  map.addSource(sourceId, source);
  map.addLayer({ id: layerId, type: 'raster', source: sourceId, layout: { visibility: 'visible' }, paint }, before);
  EXTRA_PARTS[variant]?.forEach((part) => {
    map.addSource(part.prefix + sourceId, { ...source, ...part.source });
    map.addLayer({
      id: part.prefix + layerId, type: 'raster', source: part.prefix + sourceId, ...(part.maxzoom ? { maxzoom: part.maxzoom } : {}),
      layout: { visibility: 'visible' }, paint: { ...paint, 'raster-opacity': part.opacity(variant, opacity) }
    }, before);
  });
}

/** `visible`: sense dir-ho, la visibilitat no es toca. */
export function setHdRasterOpacity(map: Map, layerId: string, variant: HdVariant, opacity: number, visible?: boolean) {
  const set = (id: string, value: ExpressionSpecification | 0) => {
    if (!map.getLayer(id)) return;
    if (visible !== undefined) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    map.setPaintProperty(id, 'raster-opacity', value as ExpressionSpecification);
  };
  set(layerId, opacity && hdVariantOpacity(variant, opacity));
  EXTRA_PARTS[variant]?.forEach((part) => set(part.prefix + layerId, opacity && part.opacity(variant, opacity)));
}

export function removeHdRaster(map: Map, layerId: string, sourceId: string) {
  ['', ...PREFIXES].forEach((prefix) => {
    if (map.getLayer(prefix + layerId)) map.removeLayer(prefix + layerId);
    if (map.getSource(prefix + sourceId)) map.removeSource(prefix + sourceId);
  });
}

/** Ja hi ha totes les tessel·les que li calen a la vista d'ara. */
export const isHdRasterLoaded = (map: Map, sourceId: string): boolean =>
  !!map.getSource(sourceId) && map.isSourceLoaded(sourceId)
  && PREFIXES.every((prefix) => !map.getSource(prefix + sourceId) || map.isSourceLoaded(prefix + sourceId));

/** De quina imatge és una font: les de més compten com la principal. */
export const hdRasterSourceOf = (sourceId: string): string => {
  const prefix = PREFIXES.find((p) => sourceId.startsWith(p));
  return prefix ? sourceId.slice(prefix.length) : sourceId;
};
