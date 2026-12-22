import { describe, it, expect } from 'vitest';
import { mapPointFor } from './mapPoint';

const SOLLER = { lat: 39.7667, lon: 2.7152 };

describe('mapPointFor — el punt que llegeix la barra', () => {
  it('sense moure el mapa, el lloc consultat, amb les seves coordenades exactes', () => {
    expect(mapPointFor({ lat: SOLLER.lat, lng: SOLLER.lon }, 7, SOLLER)).toEqual({ ...SOLLER, atPlace: true });
    // Un toc que el mou dos píxels.
    expect(mapPointFor({ lat: SOLLER.lat, lng: SOLLER.lon + 0.011 }, 7, SOLLER)).toEqual({ ...SOLLER, atPlace: true });
  });

  it('en moure\'l, el centre', () => {
    expect(mapPointFor({ lat: 38.90871, lng: 1.43249 }, 7, SOLLER)).toEqual({ lat: 38.909, lon: 1.432, atPlace: false });
  });

  it('de prop, una distància petita ja és un altre punt', () => {
    expect(mapPointFor({ lat: SOLLER.lat, lng: SOLLER.lon + 0.011 }, 12, SOLLER).atPlace).toBe(false);
  });

  it('més enllà de la línia de canvi de data, la longitud torna a entrar a -180…180', () => {
    expect(mapPointFor({ lat: 10, lng: 190 }, 4, SOLLER).lon).toBe(-170);
    const fiji = { lat: -17, lon: 179.99 };
    expect(mapPointFor({ lat: -17, lng: -179.99 }, 3, fiji).atPlace).toBe(true);
  });

  it('als pols, fins on hi ha tessel·les', () => {
    expect(mapPointFor({ lat: 89, lng: 0 }, 3, SOLLER).lat).toBe(85);
  });
});
