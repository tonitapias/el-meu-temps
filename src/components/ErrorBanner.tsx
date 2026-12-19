// src/components/ErrorBanner.tsx
// L'avís del tauler quan la previsió d'un lloc no ha arribat i no n'hi ha cap de desada (si n'hi ha, es mostra aquella:
// vegeu OfflineSnapshotBanner). Diu per què, en l'idioma de l'app, i deixa tornar-ho a provar. Abans deia sempre
// «Atenció · No s'ha pogut carregar el temps.» (el títol, en català en tots els idiomes), sense cap botó.
import { useEffect } from 'react';
import { AlertCircle, Hourglass, RefreshCw, ServerCrash, WifiOff, type LucideIcon } from 'lucide-react';
import type { TranslationType } from '../translations';
import { retriesWhenOnline, type LoadErrorKind } from '../utils/loadError';

interface ErrorBannerProps {
  kind: LoadErrorKind;
  text: TranslationType['loadError'];
  /** Torna a demanar el lloc. Sense, no hi ha botó. */
  onRetry?: () => void;
}

const ICONS: Record<LoadErrorKind, LucideIcon> = {
  offline: WifiOff,
  network: WifiOff,
  timeout: WifiOff,
  quota: Hourglass,
  server: ServerCrash,
  other: AlertCircle,
};

export default function ErrorBanner({ kind, text, onRetry }: ErrorBannerProps) {
  const Icon = ICONS[kind] ?? AlertCircle;
  const reason = text[kind] ?? text.other;

  // Sense connexió (o una xarxa que ha fallat): quan torna, es torna a provar tot sol.
  useEffect(() => {
    if (!onRetry || !retriesWhenOnline(kind)) return;
    window.addEventListener('online', onRetry);
    return () => window.removeEventListener('online', onRetry);
  }, [kind, onRetry]);

  return (
    <div role="alert" className="w-full p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-start gap-4 duration-500 shadow-lg shadow-rose-900/5">
      <div className="p-2 rounded-full bg-rose-500/10 text-rose-400 shrink-0">
        <Icon className="w-5 h-5" aria-hidden="true" />
      </div>

      <div className="flex flex-col gap-1 pt-0.5 min-w-0">
        <h3 className="text-sm font-bold text-rose-200 uppercase tracking-wider">
            {text.title}
        </h3>
        <p className="text-xs md:text-sm text-rose-300/80 font-medium leading-relaxed">
            {reason}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-2 self-start flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-100 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {text.retry}
          </button>
        )}
      </div>
    </div>
  );
}
