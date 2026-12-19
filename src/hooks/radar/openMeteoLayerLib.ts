// src/hooks/radar/openMeteoLayerLib.ts
// Punt d'entrada de la biblioteca d'Open-Meteo per a les capes que llegeixen fitxers .om (temperatura en superfície,
// isobares i vent): les carreguen amb import() només quan cal. Té fitxer propi perquè el bloc que en surt es digui
// openMeteoLayerLib-*.js i el service worker no el desi per a tothom (globIgnores de vite.config.js).
import { defaultOmProtocolSettings, LruBlockCache, type OmProtocolSettings } from '@openmeteo/weather-map-layer';

export * from '@openmeteo/weather-map-layer';

// Configuració del lector, la mateixa per a les tres capes: la biblioteca en crea un de sol per pàgina amb la primera
// que rep. Llegeix els fitxers a blocs de 8 KB en lloc dels 64 KB de fàbrica: cada lectura baixa sempre uns quants
// blocs (capçalera, índex, dades), i amb 64 KB una hora del vent de l'ECMWF eren 260 KB encara que fos una vista
// petita; amb 8 KB, 62 KB (l'AROME de 2,5 km de la vista inicial, de 520 a 220 KB). Calen més peticions, però el
// lector ajunta els blocs seguits i triga el mateix (mesurat el 19/12/2026; amb 4 KB ja anava més lent). La memòria
// de blocs és la mateixa d'abans: 8 MB.
const BLOCK_SIZE = 8 * 1024;
const MAX_BLOCKS = 1024;

// Fitxers que la biblioteca manté llegits a memòria (de fàbrica, 2): només els fa servir la temperatura, que té fins a
// tres hores vives per nivell (global i HD, MAX_LIVE_PER_TIER de useSurfaceTemperature). El valor d'un punt (un toc al
// mapa) es llegeix d'aquí: amb 2, en reproduir el radar, l'hora que es veia ja s'havia descartat i sortia «Sense
// dades». Cada fitxer és només la zona llegida: 1,4 MB l'AROME HD en una vista de mòbil (mesurat el 19/12/2026).
const MAX_STATES_WITH_DATA = 6;

export const appOmProtocolSettings: OmProtocolSettings = {
  ...defaultOmProtocolSettings,
  fileReaderConfig: { ...defaultOmProtocolSettings.fileReaderConfig, cache: new LruBlockCache(BLOCK_SIZE, MAX_BLOCKS) },
  maxStatesWithData: MAX_STATES_WITH_DATA
};
