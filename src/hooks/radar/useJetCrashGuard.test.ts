// src/hooks/radar/useJetCrashGuard.test.ts
// Quan toca el mapa lleuger (utils/lightMap.ts): amb poca memòria, o si la pàgina va caure obrint el jet.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { JET_SETTLED_MS, useJetCrashGuard } from './useJetCrashGuard';
import { isLightMap, settleLightMap } from '../../utils/lightMap';

const setMemory = (gb: number | undefined) =>
  Object.defineProperty(navigator, 'deviceMemory', { value: gb, configurable: true });
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('mapa lleuger', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    setMemory(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    Reflect.deleteProperty(navigator, 'deviceMemory');
    Reflect.deleteProperty(document, 'hidden');
  });

  it('amb 2 GB o menys, sempre; amb més, o si no se sap, el globus', () => {
    for (const gb of [0.5, 1, 2]) {
      setMemory(gb);
      expect(settleLightMap()).toBe(true);
    }
    for (const gb of [4, 8, undefined]) {
      setMemory(gb);
      expect(settleLightMap()).toBe(false);
    }
  });

  it('si la pàgina cau mentre s’obre el jet, el mapa de després és el lleuger, i es recorda', () => {
    renderHook(() => useJetCrashGuard(true)); // i aquí cau: no s'arriba a desmuntar
    expect(isLightMap()).toBe(false);
    expect(settleLightMap()).toBe(true);
    expect(settleLightMap()).toBe(true);
  });

  it('si el jet va bé, el globus es queda', () => {
    renderHook(() => useJetCrashGuard(true));
    vi.advanceTimersByTime(JET_SETTLED_MS);
    expect(settleLightMap()).toBe(false);
  });

  it('tornar al vent, tancar la pàgina o deixar-la en segon pla no són cap caiguda', () => {
    const { rerender, unmount } = renderHook(({ jet }) => useJetCrashGuard(jet), { initialProps: { jet: true } });
    rerender({ jet: false });
    expect(settleLightMap()).toBe(false);

    rerender({ jet: true });
    window.dispatchEvent(new Event('pagehide'));
    expect(settleLightMap()).toBe(false);

    rerender({ jet: false });
    rerender({ jet: true });
    setHidden(true);
    expect(settleLightMap()).toBe(false);
    setHidden(false);

    rerender({ jet: false });
    rerender({ jet: true });
    unmount();
    expect(settleLightMap()).toBe(false);
  });

  it('sense poder desar res (dades del lloc bloquejades), no falla i es queda el globus', () => {
    const denied = () => { throw new DOMException('denied', 'SecurityError'); };
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((m) => vi.spyOn(Storage.prototype, m).mockImplementation(denied));
    try {
      renderHook(() => useJetCrashGuard(true));
      expect(settleLightMap()).toBe(false);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});
