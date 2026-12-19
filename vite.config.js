// vite.config.js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Biblioteques GPL-2.0 que van dins de la web publicada (la temperatura en superfície, les isobares i el vent del radar). La GPL
// demana que la còpia distribuïda porti el text de la llicència i digui on és el codi font: third-party-licenses.txt es
// genera a cada compilació, amb les versions instal·lades (Dependabot les pot canviar).
const GPL_PACKAGES = [
  { name: '@openmeteo/weather-map-layer', source: 'https://github.com/open-meteo/weather-map-layer' },
  { name: '@openmeteo/file-reader', source: 'https://github.com/open-meteo/typescript-omfiles' }
];

function thirdPartyLicenses() {
  const nodeModules = (path) => fileURLToPath(new URL(`./node_modules/${path}`, import.meta.url));
  return {
    name: 'meteoai-third-party-licenses',
    apply: 'build',
    generateBundle() {
      const packages = GPL_PACKAGES.map(({ name, source }) => {
        const { version } = JSON.parse(readFileSync(nodeModules(`${name}/package.json`), 'utf8'));
        return `- ${name} ${version}, d'Open-Meteo. Codi font / source code: ${source}`;
      });
      const gpl = readFileSync(nodeModules('@openmeteo/weather-map-layer/LICENSE'), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-licenses.txt',
        // Amb la marca UTF-8 (BOM) al davant, el navegador llegeix bé els accents encara que el servidor no digui la
        // codificació.
        source: '﻿' + [
          'MeteoToni AI — llicències de tercers / third-party licenses',
          '',
          'El codi de MeteoToni AI és MIT: https://github.com/tonitapias/meteoai',
          "La temperatura en superfície, les isobares i el mapa de vent del radar fan servir aquestes biblioteques, sota la GNU GPL 2.0:",
          'The radar surface temperature, isobar and wind layers use these libraries, under the GNU GPL v2.0:',
          '',
          ...packages,
          '',
          '-'.repeat(78),
          '',
          gpl
        ].join('\n')
      });
    }
  };
}

// meteotoniai.com, a l'arrel. Mentre duri la mudança, deploy.yml també construeix l'adreça antiga
// (tonitapias.github.io/meteoai) amb BASE_PATH=/meteoai/.
const base = process.env.BASE_PATH || '/';

// zod 4 explica en comentaris per què fa servir `@__PURE__`, i Rollup els pren per marques mal posades: avisa i treu el
// comentari, sense cap efecte en el codi generat. S'amaga només aquest avís i només quan ve de zod. Va a l'app i al
// worker dels models regionals, que es compilen per separat.
const onwarn = (warning, warn) => {
  if (warning.code === 'INVALID_ANNOTATION' && /[\\/]node_modules[\\/]zod[\\/]/.test(warning.id ?? '')) return;
  warn(warning);
};

export default defineConfig({
  base,
  
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // Ajustat a 2MB per silenciar l'avís del motor GIS WebGL
    rollupOptions: {
      onwarn,
      output: {
        // Separem les llibreries grans per optimitzar la càrrega i la persistència a la memòria cau: un desplegament
        // només canvia el bloc principal, i qui ja té l'app no torna a baixar React, Sentry ni la resta.
        // Una funció i no la llista {bloc: [paquets]}: amb la llista, 'react-dom/client' (el renderitzador, uns 175 KB)
        // acabava al bloc principal i vendor-react feia 4 KB; i en afegir-hi Sentry, el seu bloc s'enduia 'react' i el
        // jsx-runtime, i tots els blocs de l'app en depenien.
        // La temperatura en superfície (@openmeteo/weather-map-layer) NO va aquí: un bloc manual s'enduria l'ajudant
        // de precàrrega de Vite i el bloc principal l'importaria d'entrada. Té el seu bloc per l'import dinàmic de
        // hooks/radar/openMeteoLayerLib.ts.
        manualChunks(id) {
          if (id.includes('commonjsHelpers')) return 'vendor-react';
          // El mòdul que la importa ha d'anar amb ella: sol, Rollup el fondria al bloc principal, i aquest arrossegaria
          // la gravació d'entrada.
          if (id.includes('/src/utils/sentryReplay')) return 'sentry-replay';
          if (!id.includes('/node_modules/')) return undefined;
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          // La gravació (@sentry/replay) es baixa més tard (vegeu utils/sentryReplay.ts). Ha de tenir bloc propi: un bloc
          // manual s'emporta tot el que importen els seus mòduls, i @sentry/browser la reexporta.
          if (/\/node_modules\/@sentry\/replay\//.test(id)) return 'sentry-replay';
          // Sentry, en un bloc sense «sentry» al nom: el bloc principal l'importa d'entrada, i un bloquejador de publicitat
          // que filtri per aquesta paraula al camí (n'hi ha) deixaria l'app sense arrencar. Abans anava dins el principal.
          if (/\/node_modules\/@sentry\//.test(id)) return 'vendor-errors';
          if (/\/node_modules\/(lucide-react|zod)\//.test(id)) return 'vendor-utils';
          if (/\/node_modules\/mapbox-gl\//.test(id)) return 'vendor-mapbox'; // el motor WebGL, només per al radar
          return undefined;
        }
      }
    }
  },

  worker: {
    rollupOptions: { onwarn }
  },

  // La capa de temperatura en superfície (@openmeteo/weather-map-layer) troba el seu worker i el lector WebAssembly
  // amb new URL(..., import.meta.url): si Vite la pre-empaqueta en desenvolupament, aquests camins es trenquen.
  optimizeDeps: {
    exclude: ['@openmeteo/weather-map-layer']
  },

  plugins: [
    react(),
    thirdPartyLicenses(),
    VitePWA({
      // 'prompt' (no 'autoUpdate') + workbox.skipWaiting/clientsClaim a false:
      // un SW nou NO pren el control sol — es queda "waiting" fins que
      // AutoUpdate.tsx crida updateServiceWorker() en un moment en què la
      // recàrrega no molesta (utils/autoUpdatePolicy.ts). Sense els dos flags de
      // workbox, la GENERATED SW crida self.skipWaiting() igualment encara
      // que registerType sigui 'prompt' (registerType només controla el
      // client, no el SW generat), i el nou SW pren el control mentre la
      // pestanya ja oberta segueix executant el JS antic en memòria — que és
      // precisament el que feia penjar l'app en desplegar.
      registerType: 'prompt',
      workbox: {
        skipWaiting: false,
        clientsClaim: false,
        // Per defecte només js/css/html: s'hi afegeixen les lletres del titular de benvinguda (uns 25 KB) perquè
        // sense connexió la pantalla d'inici es vegi igual.
        globPatterns: ['**/*.{js,css,html}', '**/fraunces-titular-*.woff2', '**/satisfy-titular-*.woff2'],
        // La biblioteca de la temperatura en superfície i els seus workers (uns 225 KB) només els baixa qui activa la
        // capa, i sense connexió no serveixen de res. El WebAssembly (.wasm) ja queda fora de globPatterns.
        globIgnores: [
          '**/node_modules/**/*',
          '**/openMeteoLayerLib-*.js',
          '**/worker-*.js',
          '**/om_file_format.web-*.js',
          '**/leaflet-pbf-worker-*.js'
        ],
        // El service worker respon totes les navegacions amb l'app (index.html): l'avís de llicències, que s'enllaça
        // des del README, s'ha d'obrir com a text.
        navigateFallbackDenylist: [/\/third-party-licenses\.txt$/]
      },
      devOptions: {
        enabled: true
      },
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'favicon-96x96.png', 'maskable-icon.png'],
      manifest: {
        name: 'MeteoToni AI',
        short_name: 'MeteoToni',
        description: "Previsió del temps amb quatre models mundials i, on n'hi ha, un d'alta resolució que cobreix la teva zona, amb un resum fet per IA.",
        lang: 'ca',
        theme_color: '#05060A',
        background_color: '#05060A',
        display: 'standalone',
        orientation: 'any',
        scope: base,
        start_url: base,
        icons: [
          {
            src: 'android-chrome-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'android-chrome-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
             src: 'maskable-icon.png',
             sizes: '512x512',
             type: 'image/png',
             purpose: 'maskable'
          }
        ],
        screenshots: [
          {
            src: 'screenshot-mobile.png',
            sizes: '600x1298',
            type: 'image/png',
            form_factor: 'narrow',
            label: "El temps d'ara"
          },
          {
            src: 'screenshot-desktop.png',
            sizes: '1440x780',
            type: 'image/png',
            form_factor: 'wide',
            label: "Pantalla d'inici"
          }
        ]
      }
    })
  ],

  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  }
});