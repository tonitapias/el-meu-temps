// src/utils/visibilityLevel.ts
// La banda de la visibilitat i el seu nom, compartits pel giny (VisibilityWidget) i la fila de la llista del Detall
// (utils/detailRow.ts): els talls són els de WEATHER_THRESHOLDS.VISIBILITY.
import { WEATHER_THRESHOLDS } from '../constants/weatherConfig';
import type { Language } from '../translations';

const { VISIBILITY } = WEATHER_THRESHOLDS;

export type VisibilityLevel = 'excellent' | 'good' | 'haze' | 'fog';

export const visibilityLevel = (meters: number): VisibilityLevel => {
  if (meters >= VISIBILITY.GOOD) return 'excellent';
  if (meters >= VISIBILITY.HAZE) return 'good';
  return meters >= VISIBILITY.FOG ? 'haze' : 'fog';
};

export const VISIBILITY_LEVEL_LABEL: Record<Language, Record<VisibilityLevel, string>> = {
  ca: { excellent: 'Excel·lent', good: 'Bona', haze: 'Calitja', fog: 'Boira' },
  es: { excellent: 'Excelente', good: 'Buena', haze: 'Calima', fog: 'Niebla' },
  en: { excellent: 'Excellent', good: 'Good', haze: 'Haze', fog: 'Fog' },
  fr: { excellent: 'Excellente', good: 'Bonne', haze: 'Brumes', fog: 'Brouillard' },
};
