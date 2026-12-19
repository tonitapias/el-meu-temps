// src/components/ErrorBoundary.tsx
import React, { ReactNode } from 'react';
import * as Sentry from "@sentry/react";
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { getLanguage } from '../i18n';
import type { Language } from '../translations';
import { claimChunkReload, isChunkLoadError, isChunkReloadPending, reloadPage } from '../utils/chunkRecovery';

type Scope = 'panel' | 'app';

interface ErrorBoundaryProps {
  children: ReactNode;
  /**
   * 'panel' (per defecte): una targeta dins la pestanya, i la resta del tauler continua.
   * 'app': la de més amunt (main.tsx), que ocupa tota la pantalla. Sense ella, un error fora d'una pestanya (un modal
   * que no s'ha pogut baixar, la benvinguda) desmuntava tota l'app i la deixava en blanc.
   */
  scope?: Scope;
}

interface ErrorBoundaryState {
  failure: 'none' | 'error' | 'chunk';
  reloading: boolean;
}

// El text no pot dependre de cap context de React (la de més amunt queda fora de tots): l'idioma és el de l'app, que
// src/i18n.ts té sempre al dia (useI18nLanguageSync).
const TEXT: Record<Language, {
  title: string; body: string;
  appTitle: string; appBody: string;
  chunkTitle: string; chunkBody: string; offlineBody: string;
  retry: string; reload: string; reloading: string;
}> = {
  ca: {
    title: 'Error del sistema',
    body: "No s'ha pogut carregar aquest mòdul. S'ha notificat el problema automàticament.",
    appTitle: 'Alguna cosa no ha anat bé',
    appBody: "L'app s'ha aturat per un error inesperat. S'ha notificat el problema automàticament.",
    chunkTitle: 'Cal tornar a carregar',
    chunkBody: "No s'ha pogut baixar una part de l'app. Sol passar quan n'hi ha una versió nova o quan falla la connexió.",
    offlineBody: "No s'ha pogut baixar una part de l'app perquè no hi ha connexió. Torna a carregar quan en tinguis.",
    retry: 'Reintentar',
    reload: 'Torna a carregar',
    reloading: "Actualitzant l'app…",
  },
  es: {
    title: 'Error del sistema',
    body: 'No se ha podido cargar este módulo. Se ha notificado el problema automáticamente.',
    appTitle: 'Algo no ha ido bien',
    appBody: 'La app se ha detenido por un error inesperado. Se ha notificado el problema automáticamente.',
    chunkTitle: 'Hay que volver a cargar',
    chunkBody: 'No se ha podido descargar una parte de la app. Suele pasar cuando hay una versión nueva o cuando falla la conexión.',
    offlineBody: 'No se ha podido descargar una parte de la app porque no hay conexión. Vuelve a cargar cuando tengas.',
    retry: 'Reintentar',
    reload: 'Volver a cargar',
    reloading: 'Actualizando la app…',
  },
  en: {
    title: 'System error',
    body: "This module couldn't be loaded. The problem has been reported automatically.",
    appTitle: 'Something went wrong',
    appBody: 'The app stopped because of an unexpected error. The problem has been reported automatically.',
    chunkTitle: 'Reload needed',
    chunkBody: "Part of the app couldn't be downloaded. This usually happens when there's a new version or the connection drops.",
    offlineBody: "Part of the app couldn't be downloaded because you're offline. Reload once you're back online.",
    retry: 'Retry',
    reload: 'Reload',
    reloading: 'Updating the app…',
  },
  fr: {
    title: 'Erreur système',
    body: "Ce module n'a pas pu être chargé. Le problème a été signalé automatiquement.",
    appTitle: 'Un problème est survenu',
    appBody: "L'app s'est arrêtée à cause d'une erreur inattendue. Le problème a été signalé automatiquement.",
    chunkTitle: 'Rechargement nécessaire',
    chunkBody: "Une partie de l'app n'a pas pu être téléchargée. Cela arrive souvent lors d'une nouvelle version ou d'une coupure de connexion.",
    offlineBody: "Une partie de l'app n'a pas pu être téléchargée faute de connexion. Rechargez quand vous serez de nouveau en ligne.",
    retry: 'Réessayer',
    reload: 'Recharger',
    reloading: "Mise à jour de l'app…",
  },
};

/** Quant s'espera, com a molt, que l'informe surti cap a Sentry abans de recarregar (si no, es perdria). */
const REPORT_FLUSH_MS = 1500;

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { failure: 'none', reloading: false };
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    // Actualitza l'estat perquè el següent render mostri la UI alternativa
    return { failure: isChunkLoadError(error) ? 'chunk' : 'error' };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    const scope = this.props.scope ?? 'panel';
    const chunk = isChunkLoadError(error);
    // Un tros de codi que no ha arribat: React.lazy es queda amb el rebuig, i ni «Reintentar» ni tornar a pintar ho
    // arreglen. Només una recàrrega, que després d'una publicació porta els noms nous: es fa sola un cop.
    const alreadyReloading = chunk && isChunkReloadPending();
    const autoReload = chunk && !alreadyReloading && claimChunkReload();

    // 1. Log a consola local (per desenvolupament)
    console.error("Error capturat al component:", error, errorInfo);

    // 2. Enviar informe automàtic a Sentry (amb tot l'historial de breadcrumbs que hem configurat abans)
    Sentry.captureException(error, {
        tags: { error_boundary: scope, chunk_load: chunk, chunk_auto_reload: autoReload },
        contexts: { react: { componentStack: errorInfo.componentStack } }
    });

    if (alreadyReloading || autoReload) this.setState({ reloading: true });
    if (autoReload) {
      Promise.resolve(Sentry.flush(REPORT_FLUSH_MS)).catch(() => false).then(() => reloadPage());
    }
  }

  handleAction = () => {
    // Un tros que falta o una app sencera aturada: millor començar de nou. Un error d'una targeta: tornar-la a pintar.
    if (this.state.failure === 'chunk' || this.props.scope === 'app') {
      this.setState({ reloading: true });
      reloadPage();
      return;
    }
    this.setState({ failure: 'none', reloading: false });
  };

  render() {
    const { failure, reloading } = this.state;
    if (failure === 'none') return this.props.children;

    const text = TEXT[getLanguage()] ?? TEXT.ca;
    const isApp = this.props.scope === 'app';
    const chunk = failure === 'chunk';
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const title = reloading ? text.reloading
      : chunk ? text.chunkTitle
      : isApp ? text.appTitle
      : text.title;
    const body = chunk ? (offline ? text.offlineBody : text.chunkBody) : isApp ? text.appBody : text.body;
    const action = chunk || isApp ? text.reload : text.retry;

    const card = (
        <div role="alert" className={`w-full h-full min-h-[200px] p-8 rounded-3xl bg-[#0B0C15]/80 border border-white/5 flex flex-col items-center justify-center gap-5 text-center duration-500 shadow-2xl relative overflow-hidden${isApp ? ' max-w-sm h-auto' : ''}`}>

           {/* Fons decoratiu subtil */}
           <div className="absolute top-0 right-0 w-[120px] h-[120px] bg-rose-500/10 rounded-full blur-[60px] -mr-8 -mt-8 pointer-events-none"></div>

           {/* Icona */}
           <div className={`p-3 rounded-full z-10 ${reloading ? 'bg-sky-500/10 text-sky-300' : 'bg-rose-500/10 text-rose-400 shadow-[0_0_15px_rgba(244,63,94,0.2)]'}`}>
              {reloading ? <RefreshCw className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
           </div>

           {/* Text */}
           <div className="flex flex-col gap-1.5 z-10">
              <h3 className={`text-xs font-black uppercase tracking-widest ${reloading ? 'text-sky-100' : 'text-rose-200'}`}>{title}</h3>
              {!reloading && (
                <p className="text-[10px] text-slate-400 font-mono max-w-[240px]">{body}</p>
              )}
           </div>

           {/* Botó d'Acció (mentre es recarrega sola, no cal) */}
           {!reloading && (
             <button
               type="button"
               onClick={this.handleAction}
               className="flex items-center gap-2 px-6 py-2.5 mt-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-white text-[10px] font-bold uppercase tracking-widest transition-all hover:scale-105 active:scale-95 cursor-pointer z-10 hover:shadow-[0_0_15px_rgba(255,255,255,0.1)]"
             >
               <RefreshCw className="w-3.5 h-3.5" /> {action}
             </button>
           )}
        </div>
    );

    // Tota la pantalla: no hi ha res més pintat al voltant.
    if (isApp) {
      return (
        <div className="min-h-screen w-full bg-slate-950 flex items-center justify-center p-6 font-sans">
          {card}
        </div>
      );
    }
    return card;
  }
}

export default ErrorBoundary;
