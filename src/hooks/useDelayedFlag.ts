import { useEffect, useState } from 'react';

/**
 * true només quan `flag` fa `delayMs` que és true, i false de seguida que deixa de ser-ho. Per a un avís de càrrega:
 * no surt (ni parpelleja) amb les càrregues ràpides, com les hores ja llegides per avançat en reproduir.
 */
export function useDelayedFlag(flag: boolean, delayMs: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!flag) return;
    const id = window.setTimeout(() => setShown(true), delayMs);
    return () => {
      window.clearTimeout(id);
      setShown(false);
    };
  }, [flag, delayMs]);
  return flag && shown;
}
