import { describe, it, expect } from 'vitest';
import { deviceZone, placeTime, placeZone } from './placeClock';

const at = (iso: string) => Date.parse(iso) / 1000;

describe('el rellotge del lloc', () => {
  it('l\'hora és la del lloc, sigui on sigui el dispositiu', () => {
    // Little Rock, 22/12/2026: el mapa deia les 23:10 de Catalunya quan allà eren les 16:10.
    const sec = at('2026-12-22T22:10:00Z');
    expect(placeTime(sec, placeZone('America/Chicago', -21600))).toBe('16:10');
    expect(placeTime(sec, placeZone('Europe/Madrid', 3600))).toBe('23:10');
    expect(placeTime(sec, placeZone('Asia/Kathmandu', 20700))).toBe('03:55');
  });

  it('segueix el canvi d\'hora del lloc', () => {
    const madrid = placeZone('Europe/Madrid', 3600);
    expect(placeTime(at('2027-03-28T00:50:00Z'), madrid)).toBe('01:50');
    expect(placeTime(at('2027-03-28T01:00:00Z'), madrid)).toBe('03:00');
  });

  it('amb un nom de fus que el navegador no coneix, va amb el desplaçament', () => {
    expect(placeTime(at('2026-12-22T22:10:00Z'), placeZone('Mart/Olympus', -10800))).toBe('19:10');
    expect(placeTime(at('2026-12-22T22:10:00Z'), placeZone(undefined, 19800))).toBe('03:40');
  });

  it('si del lloc no se\'n sap res, la del dispositiu', () => {
    const sec = at('2026-12-22T22:10:00Z');
    const d = new Date(sec * 1000);
    const device = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    expect(placeTime(sec, deviceZone())).toBe(device);
    expect(placeTime(sec, placeZone(undefined, undefined))).toBe(device);
    expect(placeTime(sec, placeZone('', NaN))).toBe(device);
    expect(placeTime(sec, placeZone('Mart/Olympus', null))).toBe(device);
  });

  it('a UTC, desplaçament 0, no es confon amb no saber-ne res', () => {
    expect(placeTime(at('2026-12-22T22:10:00Z'), placeZone(null, 0))).toBe('22:10');
  });

  it('sense hora, guions', () => {
    const zone = placeZone('Europe/Madrid', 3600);
    expect([null, undefined, NaN].map((v) => placeTime(v, zone))).toEqual(['--:--', '--:--', '--:--']);
  });
});
