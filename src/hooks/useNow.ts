import { useEffect, useState } from 'react';

/**
 * L'hora (segons Unix), posada al dia cada `everyMs` i en tornar a l'app: en segon pla, el navegador atura o espaia els
 * temporitzadors.
 */
export function useNow(everyMs: number): number {
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const update = () => { if (!document.hidden) setNowSec(Date.now() / 1000); };
    const timer = setInterval(update, everyMs);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [everyMs]);
  return nowSec;
}
