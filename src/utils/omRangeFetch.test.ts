// src/utils/omRangeFetch.test.ts
import { describe, it, expect, vi } from 'vitest';
import { installOmRangeFetch, isOmRangeRequest, joinRanges } from './omRangeFetch';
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

describe('omRangeFetch → els trossos seguits, en una sola petició', () => {
  // Un fitxer de 1.000 bytes: cada byte, la seva posició (mòdul 251).
  const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
  const rangeHeader = (init?: RequestInit) => new Headers(init?.headers).get('Range') ?? '';
  const serve = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(rangeHeader(init)) ?? [];
    return new Response(file.slice(Number(from), Number(to) + 1), { status: 206 });
  };
  const setup = (impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = serve) => {
    const inner = vi.fn(impl);
    const target = { fetch: inner as unknown as typeof fetch };
    installOmRangeFetch(target);
    const get = (from: number, to: number, signal?: AbortSignal, url = OM) => target.fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal });
    return { get, asked: () => inner.mock.calls.map(([, init]) => rangeHeader(init)), inner };
  };
  const bytes = async (response: Promise<Response>) => new Uint8Array(await (await response).arrayBuffer());

  it('els que es demanen alhora i es toquen van junts, i cadascun rep els seus bytes', async () => {
    const { get, asked, inner } = setup();
    const [b, a, c, other] = await Promise.all([bytes(get(100, 199)), bytes(get(0, 99)), bytes(get(300, 349)), bytes(get(200, 299, undefined, `${OM}2`))]);
    expect(asked().sort()).toEqual(['bytes=0-199', 'bytes=200-299', 'bytes=300-349']);
    expect(inner.mock.calls.every(([, init]) => init?.cache === 'no-store')).toBe(true);
    expect(a).toEqual(file.slice(0, 100));
    expect(b).toEqual(file.slice(100, 200));
    expect(c).toEqual(file.slice(300, 350));
    expect(other).toEqual(file.slice(200, 300));
  });

  it('una petició no passa de 128 KB', () => {
    const blocks = Array.from({ length: 40 }, (_, i) => ({ start: i * 8192, end: (i + 1) * 8192 - 1 }));
    expect(joinRanges(blocks).map((run) => run.length)).toEqual([16, 16, 8]);
  });

  it('cancel·lar-ne un no atura els altres; cancel·lar-los tots atura la petició', async () => {
    let sent: AbortSignal | null | undefined;
    let answer: (r: Response) => void = () => {};
    const { get } = setup((_input, init) => new Promise((resolve, reject) => {
      sent = init?.signal;
      sent?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      answer = resolve;
    }));
    const one = new AbortController(), two = new AbortController();
    const first = get(0, 9, one.signal), second = get(10, 19, two.signal);
    await new Promise((r) => setTimeout(r, 5));
    one.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent?.aborted).toBe(false);
    answer(new Response(file.slice(0, 20), { status: 206 }));
    expect(await bytes(second)).toEqual(file.slice(10, 20));

    const three = new AbortController(), four = new AbortController();
    const both = Promise.allSettled([get(0, 9, three.signal), get(10, 19, four.signal)]);
    await new Promise((r) => setTimeout(r, 5));
    three.abort();
    four.abort();
    expect((await both).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(sent?.aborted).toBe(true);
  });

  it('una lectura cancel·lada abans de sortir no es demana', async () => {
    const { get, asked } = setup();
    const gone = new AbortController();
    const cancelled = get(0, 9, gone.signal);
    const kept = bytes(get(10, 19));
    gone.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await kept;
    expect(asked()).toEqual(['bytes=10-19']);
  });

  it('un error del servidor arriba a tots; si no fa cas del Range, cadascun pel seu compte', async () => {
    const down = setup(async () => new Response(null, { status: 503 }));
    expect((await Promise.all([down.get(0, 9), down.get(10, 19)])).map((r) => r.status)).toEqual([503, 503]);
    expect(down.asked()).toEqual(['bytes=0-19']);

    const noRange = setup(async (input, init) => (rangeHeader(init) === 'bytes=0-19' ? new Response(file) : serve(input, init)));
    const [a, b] = await Promise.all([bytes(noRange.get(0, 9)), bytes(noRange.get(10, 19))]);
    expect(a).toEqual(file.slice(0, 10));
    expect(b).toEqual(file.slice(10, 20));
  });
});
