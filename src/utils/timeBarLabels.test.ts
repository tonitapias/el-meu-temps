import { describe, it, expect } from 'vitest';
import { placeLabels, type TimeBarLabel } from './timeBarLabels';

const label = (text: string, at: number, anchor: TimeBarLabel['anchor'] = 'middle'): TimeBarLabel => ({ text, at, anchor, tone: 'plain' });
const texts = (labels: TimeBarLabel[], px: number) => placeLabels(labels, px).map((l) => l.text);

describe('placeLabels', () => {
  it('la que en trepitja una d\'anterior no surt', () => {
    expect(texts([label('ARA', 0.5), label('21:00', 0.52), label('20:00', 0.1)], 300)).toEqual(['ARA', '20:00']);
  });

  it('cap surt de la pista: les dels extrems s\'hi corren a dins', () => {
    for (const l of placeLabels([label('20:00', 0), label('23:00', 1)], 300)) {
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.left + l.width).toBeLessThanOrEqual(300);
    }
  });

  it('una que s\'acaba en una línia queda a l\'esquerra de la línia, o no surt', () => {
    const [ara] = placeLabels([label('MAINTENANT', 0.6, 'end')], 300);
    expect(ara.left + ara.width).toBeLessThan(180);
    expect(texts([label('MAINTENANT', 0.1, 'end')], 300)).toEqual([]);
  });

  it('una que comença en una línia queda a la dreta de la línia, o no surt', () => {
    const [first] = placeLabels([label('00:00', 0.6, 'start')], 300);
    expect(first.left).toBeGreaterThan(180);
    expect(texts([label('00:00', 0.95, 'start')], 300)).toEqual([]);
  });

  it('en una pista més estreta que el text, res', () => {
    expect(texts([label('20:00', 0.5)], 20)).toEqual([]);
  });
});
