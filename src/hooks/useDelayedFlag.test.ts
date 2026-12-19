import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDelayedFlag } from './useDelayedFlag';

describe('useDelayedFlag', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('surt només si dura més del retard, i s\'apaga de seguida', () => {
    const { result, rerender } = renderHook(({ flag }) => useDelayedFlag(flag, 600), { initialProps: { flag: true } });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(599); });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
    rerender({ flag: false });
    expect(result.current).toBe(false);
  });

  it('una càrrega curta no el fa sortir, i la següent torna a esperar el retard', () => {
    const { result, rerender } = renderHook(({ flag }) => useDelayedFlag(flag, 600), { initialProps: { flag: true } });
    act(() => { vi.advanceTimersByTime(300); });
    rerender({ flag: false });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current).toBe(false);
    // Una de llarga, apagada, i una altra: no surt de seguida per la d'abans.
    rerender({ flag: true });
    act(() => { vi.advanceTimersByTime(600); });
    expect(result.current).toBe(true);
    rerender({ flag: false });
    rerender({ flag: true });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(600); });
    expect(result.current).toBe(true);
  });
});
