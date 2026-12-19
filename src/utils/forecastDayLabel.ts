import type { Language } from '../translations';
import { getSafeLocale } from './formatters';

const dayStart = (sec: number) => {
  const d = new Date(sec * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/**
 * Avui, demà o el dia de la setmana («dl. 22») d'una hora de la previsió, en l'idioma de l'app i a l'hora del mòbil.
 * `today` i `tomorrow` són les paraules ja traduïdes.
 */
export function forecastDayLabel(sec: number, nowSec: number, lang: Language, today: string, tomorrow: string): string {
  const days = Math.round((dayStart(sec) - dayStart(nowSec)) / 86_400_000);
  if (days === 0) return today;
  if (days === 1) return tomorrow;
  return new Date(sec * 1000).toLocaleDateString(getSafeLocale(lang), { weekday: 'short', day: 'numeric' });
}
