// src/utils/detailCardInput.ts
// De les lectures d'ara (detailReadings.ts) a l'entrada del nom accessible (detailCardLabel.ts): la targeta sencera i la
// fila compacta d'un mateix giny tenen així exactament el mateix nom («Vent 27 km/h O · Detall»).
import type { DetailCardInput } from './detailCardLabel';
import type { DetailReadings } from './detailReadings';
import type { DetailRowId } from './detailRow';
import type { WeatherUnit } from './formatters';

export const detailCardInput = (id: DetailRowId, r: DetailReadings, unit: WeatherUnit): DetailCardInput => {
  switch (id) {
    case 'wind': return { id, kmh: r.windKmh, degrees: r.windDegrees };
    case 'uv': return { id, index: r.uvIndex };
    case 'visibility': return { id, meters: r.visibility.meters, bound: r.visibility.bound };
    case 'cloudLayers': return { id, low: r.cloudLow, mid: r.cloudMid, high: r.cloudHigh };
    case 'pressure': return { id, hpa: r.pressureHpa };
    case 'dewPoint': return { id, celsius: r.dewPoint };
    case 'cape': return { id, jkg: r.cape };
    case 'aqi': return { id, current: r.aqiCurrent };
    case 'snowLevel': return { id, freezingLevel: r.freezingLevel, unit, inversion: r.snowInversion };
  }
};
