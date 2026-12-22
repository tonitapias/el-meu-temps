// src/utils/rainPalette.ts
// Els colors de la pluja del radar segons la paleta del mapa: per a la llegenda (radar/RadarLegend.tsx) i per a la barra
// de temps (radar/RadarPlaybackControls.tsx).
import { RAIN_OVER_TEMP_LEGEND_COLORS } from './surfaceTemperature';

export type RadarPalette = 'nexrad' | 'rainviewer' | 'overTemperature';

// Precipitació: escala 6 de RainViewer/LibreWXR (NEXRAD Level III), un color
// cada 5 dBZ de 5 a 65 (taula oficial rainviewer_api_colors_table.csv). Les
// tessel·les van sense l'opció de neu (RADAR_TILE_OPTIONS): la neu surt amb
// els mateixos colors segons la intensitat, i per això la fila diu "Pluja o
// neu". Amb la neu activada, la neu moderada tenia el blau de la pluja feble.
const RAIN_LEGEND_COLORS = [
  '#00efe7', '#009cf7', '#0000f7', '#00ff00', '#03b703', '#087305', '#ffff00',
  '#ecce00', '#fe9300', '#ff0000', '#bd0000', '#d70065', '#fe00fe'
];
// RainViewer (si LibreWXR no respon, no envia imatges o és encallat, vegeu useRadarSources) no
// fa cas de l'esquema i pinta sempre la seva paleta "Universal Blue": els
// mateixos passos de 5 a 65 dBZ de la seva taula (comprovats sobre tessel·les
// reals el 2026-11-12: la plugim beix de 10 dBZ i els blaus de 15 i 24 dBZ).
const RAINVIEWER_LEGEND_COLORS = [
  '#928871', '#cec087', '#88ddee', '#00a3e0', '#0077aa', '#005588', '#ffee00',
  '#ffaa00', '#ff4400', '#c10000', '#ffaaff', '#ff77ff', '#ffffff'
];

/**
 * Els 13 colors de la llegenda, un cada 5 dBZ de 5 a 65. Amb la temperatura en superfície, la pluja de LibreWXR va amb la
 * rampa de sobre la temperatura (RAIN_OVER_TEMP_LEGEND_COLORS).
 */
export const rainLegendColors = (palette: RadarPalette): string[] =>
  palette === 'rainviewer' ? RAINVIEWER_LEGEND_COLORS : palette === 'overTemperature' ? RAIN_OVER_TEMP_LEGEND_COLORS : RAIN_LEGEND_COLORS;

/** El color de la llegenda per a una reflectivitat; null per sota de 5 dBZ (no hi ha pluja que compti). */
export const rainColor = (dbz: number, palette: RadarPalette): string | null =>
  dbz < 5 ? null : rainLegendColors(palette)[Math.min(12, Math.floor((dbz - 5) / 5))];
