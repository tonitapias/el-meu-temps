import type { Language } from '../translations';
import { getSafeLocale } from './formatters';
import { diffDays, localDateOf, type ZoneCtx } from './solar/solarTime';

/**
 * Avui, demà o el dia de la setmana («dl. 22») d'una hora de la previsió, en l'idioma de l'app i pel calendari del lloc
 * consultat. `today` i `tomorrow` són les paraules ja traduïdes.
 */
export function forecastDayLabel(sec: number, nowSec: number, lang: Language, today: string, tomorrow: string, zone: ZoneCtx): string {
  const date = localDateOf(sec * 1000, zone);
  const days = diffDays(localDateOf(nowSec * 1000, zone), date);
  if (days === 0) return today;
  if (days === 1) return tomorrow;
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(getSafeLocale(lang), { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
}
