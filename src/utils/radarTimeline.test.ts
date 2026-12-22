import { describe, it, expect } from 'vitest';
import { buildRadarTimeline, lastMeasuredSec, projectionQuery } from './radarTimeline';

const T = 1_797_970_200;
const frame = (offsetMin: number) => ({ time: T + offsetMin * 60, path: `/v2/radar/${T + offsetMin * 60}` });
const data = (nowcast: number[], past = [-20, -10, 0]) => ({
  host: 'https://api.librewxr.net', radar: { past: past.map(frame), nowcast: nowcast.map(frame) }
}) as unknown as Parameters<typeof buildRadarTimeline>[0];

describe('buildRadarTimeline', () => {
  it('les mesurades i, a continuació, la projecció; «ara» és l\'última mesurada', () => {
    const { frames, nowIndex, host } = buildRadarTimeline(data([10, 20]), true);
    expect(host).toBe('https://api.librewxr.net');
    expect(frames.map((f) => (f.time - T) / 60)).toEqual([-20, -10, 0, 10, 20]);
    expect(frames.map((f) => f.projected)).toEqual([false, false, false, true, true]);
    expect(nowIndex).toBe(2);
  });

  // LibreWXR serveix la projecció de les 21:00 i la imatge mesurada de les 21:00 a la mateixa adreça.
  it('cada projecció té una adreça pròpia, diferent de la imatge mesurada i de la d\'una altra passada', () => {
    const { frames } = buildRadarTimeline(data([10]), true);
    expect(frames[3].query).toBe(`?p=${T}`);
    expect(frames.slice(0, 3).every((f) => f.query === '')).toBe(true);
    expect(projectionQuery(T)).not.toBe(projectionQuery(T - 600));
  });

  it('la projecció no passa d\'una hora ni torna enrere', () => {
    const { frames } = buildRadarTimeline(data([-10, 0, 10, 60, 70]), true);
    expect(frames.map((f) => (f.time - T) / 60)).toEqual([-20, -10, 0, 10, 60]);
    expect(frames[2].projected).toBe(false);
  });

  it('sense projecció (imatge vella, o RainViewer) s\'acaba a l\'última mesurada', () => {
    expect(buildRadarTimeline(data([10, 20]), false)).toMatchObject({ nowIndex: 2, frames: [{}, {}, {}] });
    expect(buildRadarTimeline(data([]), true).frames).toHaveLength(3);
  });

  it('sense cap imatge no hi ha «ara»', () => {
    expect(buildRadarTimeline(data([10], []), true)).toMatchObject({ nowIndex: -1, frames: [] });
    expect(lastMeasuredSec(null)).toBeNull();
    expect(lastMeasuredSec(data([10]))).toBe(T);
  });
});
