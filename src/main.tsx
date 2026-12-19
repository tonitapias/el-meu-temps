// src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from "@sentry/react";
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';

// Contexts
import { GeoLocationProvider } from './context/GeoLocationContext';
import { APP_VERSION } from './utils/appVersion';
import { createSentryPrivacy } from './utils/telemetryPrivacy';
import { importMovedData } from './utils/addressMove';
import { installLastPressedTracking } from './utils/lastPressed';
import { recordSentryBreadcrumb, recordSentryEvent } from './utils/debugLog';

// Mudança de l'adreça antiga (#migra=…): es desa i es treu de l'adreça abans que Sentry la llegeixi.
importMovedData();

// L'últim control premut: el focus hi torna en tancar un modal encara que el navegador no l'hagi enfocat (Safari).
installLastPressedTracking();

// Privadesa: res del que va a Sentry porta la posició exacta (coordenades a ~1 km, l'adreça de l'app sense el lloc).
// Només es neteja la còpia que s'envia; l'enllaç per compartir i les peticions conserven tota la precisió.
const sentryPrivacy = createSentryPrivacy({
  appOrigin: typeof window !== 'undefined' ? window.location.origin : '',
  appBase: import.meta.env.BASE_URL,
});

// --- 1. CONFIGURACIÓ DE SENTRY ---
// environment/release separen el trànsit de `npm run dev` de producció i permeten
// atribuir errors a una versió concreta. tracesSampleRate baix en producció evita
// esgotar la quota amb trànsit real (en dev mantenim 100% per depurar còmodament).
Sentry.init({
  dsn: "https://5d21e95a14abe6e5779f825cd519765c@o4510759217856512.ingest.de.sentry.io/4510759236075600",
  environment: import.meta.env.MODE,
  release: `meteoai@${APP_VERSION}`,
  integrations: [
    // Sense una transacció per cada canvi de pestanya o de modal: totes fan pushState, i a l'auditoria d'UX del
    // 16/11/2026 (M10) cada canvi enviava 2 sobres (23 en 4 minuts) i Sentry va respondre 429 als 41 s.
    Sentry.browserTracingIntegration({ instrumentNavigation: false }),
    // Una sessió per càrrega de pàgina. Per defecte (cicle "route") n'obre una de nova a cada canvi d'adreça: tanca i
    // envia la vella i envia la nova, 2 sobres per pestanya (?tab=) i 18 en 49 s (auditoria d'UX, segona volta, M10).
    Sentry.browserSessionIntegration({ lifecycle: 'page' }),
    // Errors, traces i repeticions hi passen abans d'enviar-se (l'adreça de la pàgina, les dades extra, les traces).
    sentryPrivacy.integration,
  ],
  // Les molles de pa (navegacions, peticions, consola) es netegen en crear-se: Replay ja rep la versió neta.
  // Les d'avís o d'error en surten també, ja netes, cap al registre del panell de depuració (utils/debugLog.ts).
  beforeBreadcrumb: (breadcrumb) => {
    const clean = sentryPrivacy.beforeBreadcrumb(breadcrumb);
    recordSentryBreadcrumb(clean);
    return clean;
  },
  // Traces: un 5 % de les càrregues en producció (abans un 20 %). Repeticions: només de les sessions amb un error (abans
  // també un 10 % de totes, que pujaven trossos de gravació tota l'estona i esgotaven el límit d'enviaments).
  tracesSampleRate: import.meta.env.PROD ? 0.05 : 1.0,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,
});

// Còpia local de cada error o avís que l'app passa a Sentry, per al registre del panell de depuració. No el modifica
// ni l'atura: el torna tal com ha arribat, i recordSentryEvent no pot llançar.
Sentry.addEventProcessor((event) => {
  recordSentryEvent(event);
  return event;
});

// Replay s'afegeix un cop el navegador ha respirat (idle) o, com a màxim, als 3s —
// el seu propi arrencament (observadors DOM, snapshot inicial) és treball síncron que
// Lighthouse marcava com el gruix del Total Blocking Time durant la càrrega inicial.
// Els sampling rates de dalt ja decideixen quines sessions es graven; ajornar l'inici
// uns instants no en perd cap de real, només deixa sense repetició els errors dels
// primers instants de vida de la pàgina (abans que aquest callback s'executi).
// beforeAddRecordingEvent: les navegacions i les peticions que la gravació desa pel seu compte (els elements de pàgina
// amb coordenades als atributs porten data-sentry-block: la posició compartida).
// El codi de la gravació es baixa en aquest moment, en un fragment a part (vegeu utils/sentryReplay.ts): abans anava
// dins el fragment d'entrada. Si no es pot baixar (sense xarxa), l'app continua igual, només sense gravació.
const startReplay = () => {
  import('./utils/sentryReplay')
    .then(({ replayIntegration }) => {
      Sentry.addIntegration(replayIntegration({
        beforeAddRecordingEvent: sentryPrivacy.beforeAddRecordingEvent,
      }));
    })
    .catch(() => { /* sense gravació: la resta de Sentry continua */ });
};
if (typeof window !== 'undefined') {
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(startReplay, { timeout: 3000 });
  } else {
    setTimeout(startReplay, 1500);
  }
}

// --- 2. RENDERITZACIÓ SEGURA ---
const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error("ERROR CRÍTIC: No s'ha trobat l'element 'root' al index.html");
}

// La protecció de més amunt: el que no recull cap altra (un modal o la benvinguda que no s'han pogut baixar, sobretot
// just després d'una publicació) ja no deixa la pantalla en blanc. Vegeu components/ErrorBoundary.tsx.
ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ErrorBoundary scope="app">
      <GeoLocationProvider>
        <App />
      </GeoLocationProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);