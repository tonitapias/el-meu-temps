import { useEffect, useState } from 'react';

/** L'últim valor que ha durat `ms` sense canviar: en arrossegar una barra, les hores per on es passa no es demanen. */
export function useSettledValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
