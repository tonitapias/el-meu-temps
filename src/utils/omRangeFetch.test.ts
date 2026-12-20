// src/utils/omRangeFetch.test.ts
import { describe, it, expect, vi } from 'vitest';
import { installOmRangeFetch, isOmRangeRequest } from './omRangeFetch';
import { SPATIAL_BASE } from './surfaceTemperature';

const OM = `${SPATIAL_BASE}/meteofrance_arome_france_hd/2026/12/20/0600Z/2026-12-20T1200.om`;

describe('omRangeFetch → les lectures a trossos dels .om, sense la memòria cau HTTP', () => {
  it('només les peticions amb Range als fitxers d\'Open-Meteo, i si no porten ja un mode de memòria cau', () => {
    expect(isOmRangeRequest(OM, { headers: { Range: 'bytes=0-8191' } })).toBe(true);
    expect(isOmRangeRequest(new URL(OM), { headers: new Headers({ range: 'bytes=0-8191' }) })).toBe(true);
    expect(isOmRangeRequest(OM, { headers: [['Range', 'bytes=0-8191']] })).toBe(true);
    // La capçalera (HEAD), el latest.json, altres llocs i un mode triat no es toquen.
    expect(isOmRangeRequest(OM, { method: 'HEAD' })).toBe(false);
    expect(isOmRangeRequest(`${SPATIAL_BASE}/ecmwf_ifs/latest.json`)).toBe(false);
    expect(isOmRangeRequest('https://api.meteotoniai.com/forecast', { headers: { Range: 'bytes=0-1' } })).toBe(false);
    expect(isOmRangeRequest(OM, { headers: { Range: 'bytes=0-8191' }, cache: 'force-cache' })).toBe(false);
  });

  it('el fetch embolcallat hi afegeix cache: no-store i deixa la resta igual; una sola vegada', async () => {
    const inner = vi.fn(async () => new Response('ok'));
    const target = { fetch: inner as unknown as typeof fetch };
    installOmRangeFetch(target);
    installOmRangeFetch(target);

    const signal = new AbortController().signal;
    await target.fetch(OM, { headers: { Range: 'bytes=0-8191' }, signal });
    expect(inner).toHaveBeenLastCalledWith(OM, { headers: { Range: 'bytes=0-8191' }, signal, cache: 'no-store' });

    await target.fetch('https://api.meteotoniai.com/forecast');
    expect(inner).toHaveBeenLastCalledWith('https://api.meteotoniai.com/forecast', undefined);
    expect(inner).toHaveBeenCalledTimes(2);
  });
});
