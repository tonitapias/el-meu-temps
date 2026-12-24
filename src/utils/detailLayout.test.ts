// src/utils/detailLayout.test.ts
import { describe, it, expect } from 'vitest';
import { layoutDetailHighlights } from './detailLayout';
import { DETAIL_TAB_WIDGETS } from '../components/tabs/dashboardTabs';
import type { DetailWidgetId } from '../components/detailWidgetIds';

// Tot el que pot destacar, en l'ordre de la pestanya: totes les combinacions.
const IDS = DETAIL_TAB_WIDGETS.filter(id => id !== 'temperature' && id !== 'cloudLayers');
const COMBOS = Array.from({ length: 2 ** IDS.length }, (_, mask) => IDS.filter((_id, i) => (mask >> i) & 1));

const spanOf = (cls: string) => Number(/xl:col-span-(\d+)/.exec(cls)?.[1]);

/** Les files d'una graella de 12 amb `grid-flow-dense`: cada targeta va a la primera fila on hi cap. */
const packRows = (spans: number[]): number[] => {
  const rows: number[] = [];
  for (const span of spans) {
    const free = rows.findIndex(used => used + span <= 12);
    if (free === -1) rows.push(span); else rows[free] += span;
  }
  return rows;
};

describe('layoutDetailHighlights', () => {
  it('amb una sola fila de targetes, la llista va al costat; amb més, a sota', () => {
    const beside = (ids: DetailWidgetId[]) => layoutDetailHighlights(ids).listBeside;
    expect(beside([])).toBe(true);
    expect(beside(['wind'])).toBe(true);
    expect(beside(['aqi'])).toBe(true);
    expect(beside(['wind', 'uv'])).toBe(true);
    expect(beside(['wind', 'aqi'])).toBe(false);
    expect(beside(['aqi', 'snowLevel'])).toBe(false);
    expect(beside(['wind', 'uv', 'cape'])).toBe(false);
  });

  it('amb la llista a sota, totes les files de targetes queden plenes, destaqui el que destaqui', () => {
    expect(COMBOS).toHaveLength(256);
    for (const ids of COMBOS) {
      const { listBeside, placement } = layoutDetailHighlights(ids);
      if (listBeside) { expect(placement).toEqual({}); continue; }
      const cls = ids.map(id => placement[id] ?? '');
      const ordered = [...cls.filter(c => !c.includes('order-last')), ...cls.filter(c => c.includes('order-last'))];
      expect(packRows(ordered.map(spanOf)).every(used => used === 12), ids.join('+')).toBe(true);
    }
  });

  it('les panoràmiques no baixen mai de mitja fila', () => {
    for (const ids of COMBOS) {
      const { placement } = layoutDetailHighlights(ids);
      for (const id of ['aqi', 'snowLevel'] as const) if (placement[id]) expect(spanOf(placement[id])).toBeGreaterThanOrEqual(6);
    }
  });

  it('a la graella de dues columnes, la fila sencera és per a les panoràmiques i per a la que quedaria sola', () => {
    expect(layoutDetailHighlights(['wind']).fullRow).toEqual(['wind']);
    expect(layoutDetailHighlights(['wind', 'uv']).fullRow).toEqual([]);
    expect(layoutDetailHighlights(['wind', 'uv', 'aqi', 'cape']).fullRow).toEqual(['aqi', 'cape']);
  });
});
