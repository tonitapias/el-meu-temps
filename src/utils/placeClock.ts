// src/utils/placeClock.ts
// El rellotge del radar i del mapa de vent: les hores del lloc consultat, com a la resta de l'app, i no les del dispositiu.
//
// ABANS: el mapa deia les hores del mòbil. Des de Catalunya, amb Little Rock obert a les 16:11 d'allà, el radar deia 23:10
// (22/12/2026), i al vent «avui» i «demà» canviaven a la mitjanit d'aquí.
import { localClock, makeZoneCtx, type ZoneCtx } from './solar/solarTime';

/** El fus del dispositiu: només si del lloc no se'n sap cap. */
export const deviceZone = (): ZoneCtx =>
  makeZoneCtx(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset() * 60);

/** El fus del lloc, amb les dades d'Open-Meteo: el nom («America/Chicago») o, si el navegador no el coneix, el desplaçament. */
export const placeZone = (timezone: unknown, utcOffsetSec: unknown): ZoneCtx => {
  const name = typeof timezone === 'string' && timezone.trim() !== '' ? timezone : null;
  const offset = typeof utcOffsetSec === 'number' && Number.isFinite(utcOffsetSec) ? utcOffsetSec : null;
  const zone = makeZoneCtx(name, offset);
  return zone.tz === null && offset === null ? deviceZone() : zone;
};

/** «16:10»: sempre en 24 h. Sense hora, «--:--». */
export const placeTime = (sec: number | null | undefined, zone: ZoneCtx): string =>
  sec === null || sec === undefined ? '--:--' : localClock(sec * 1000, zone);
