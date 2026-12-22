// src/components/radar/RadarPlaybackControls.test.tsx
// La barra de temps del radar: què diu de cada imatge (mesurada, d'ara o projectada), les columnes de pluja i com s'hi
// mou el dit i el teclat.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { changeLanguage } from '../../i18n';
import { TRANSLATIONS, type Language } from '../../translations';
import { placeZone } from '../../utils/placeClock';
import { RadarPlaybackControls } from './RadarPlaybackControls';

const NOW_S = 1_794_870_000; // una hora en punt
const CA = TRANSLATIONS.ca;
const hhmm = (ts?: number | null) => (ts ? new Date(ts * 1000).toISOString().slice(11, 16) : '--:--');
// Quatre imatges mesurades, fins ara, i tres de projectades.
const PAST = [-30, -20, -10, 0].map((m) => NOW_S + m * 60);
const ALL = [...PAST, ...[10, 20, 30].map((m) => NOW_S + m * 60)];
type Props = Parameters<typeof RadarPlaybackControls>[0];
const UTC = placeZone('UTC', 0);
const setup = (frameIndex: number, extra: Partial<Props> = {}) => {
  const onSeek = vi.fn();
  const view = render(
    <RadarPlaybackControls isPlaying={false} togglePlay={() => {}} frameTimes={ALL} frameIndex={frameIndex} nowIndex={3} onSeek={onSeek}
      nowSec={NOW_S + 120} placeRain={[]} atPlace palette="nexrad" zone={UTC} {...extra} />
  );
  return { onSeek, ...view };
};
const slider = () => screen.getByRole('slider', { name: CA.radarTimeline });
const inTrack = (text: string) => [...screen.getByTestId('radar-track').querySelectorAll('span')].some((s) => s.textContent === text);

afterEach(() => { changeLanguage('ca'); });

describe('RadarPlaybackControls — què és cada imatge', () => {
  it('l\'última mesurada, si és recent, és «ara»', () => {
    setup(3);
    expect(screen.getByText(CA.now)).toBeInTheDocument();
    expect(inTrack('ARA')).toBe(true);
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(NOW_S)}, la més recent`);
  });

  it('una d\'anterior, quant fa segons el rellotge', () => {
    setup(1);
    expect(screen.getByText('FA 22 MIN')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[1])}, fa 22 min`);
  });

  it('una de projectada ho diu, amb els minuts des d\'ara', () => {
    setup(5);
    expect(screen.getByText('PROJECCIÓ +20 MIN')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(ALL[5])}, projecció de +20 min`);
  });

  it('el final de la barra diu fins on arriba la projecció: +1 h només si és una hora', () => {
    const { unmount } = setup(3);
    expect(inTrack('+30 min')).toBe(true);
    unmount();
    setup(3, { frameTimes: [...PAST, ...[10, 20, 30, 40, 50, 60].map((m) => NOW_S + m * 60)] });
    expect(inTrack('+1 h')).toBe(true);
  });

  // Vist el 22/12/2026 a les 23:50: el cursor d'ara tapava el «0» de «00:00».
  it('l\'hora de la primera imatge projectada comença a la dreta del cursor d\'ara', () => {
    const shifted = ALL.map((ts) => ts - 600); // l'última mesurada, a menys deu; la primera projectada, a l'hora en punt
    setup(3, { frameTimes: shifted });
    const label = [...screen.getByTestId('radar-track').querySelectorAll('span')].find((s) => s.textContent === hhmm(NOW_S));
    // La pista mesura 292 px fins que es pot mesurar; la línia d'ara és al final de la quarta columna de set.
    expect(parseFloat(label?.style.left ?? '0')).toBeGreaterThan((4 / 7) * 292);
  });

  // Little Rock, 22/12/2026: a les 16:10 d'allà, la barra deia les 23:10 de Catalunya.
  it('les hores són les del lloc consultat, no les del dispositiu', () => {
    setup(3, { zone: placeZone('America/Chicago', -21600) });
    const there = hhmm(NOW_S - 6 * 3600);
    expect(screen.getByText(there, { selector: '[data-testid="radar-scrubber"] > span *' })).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${there}, la més recent`);
    expect(inTrack(there)).toBe(true);
    expect(inTrack(hhmm(NOW_S))).toBe(false);
  });

  // UTC+5:45: les imatges, una cada 10 min, no hi cauen mai a l'hora en punt.
  it('al Nepal, on cap imatge és a l\'hora en punt, la pista també porta hores', () => {
    const times = [...Array(19)].map((_, k) => NOW_S + (k - 12) * 600);
    setup(12, { frameTimes: times, nowIndex: 12, zone: placeZone('Asia/Kathmandu', 20700) });
    const labels = [...screen.getByTestId('radar-track').querySelectorAll('span')].map((s) => s.textContent ?? '').filter((text) => /^\d\d:\d\d$/.test(text));
    expect(labels.length).toBeGreaterThanOrEqual(2);
    expect(labels.every((text) => text.endsWith(':05'))).toBe(true);
  });

  // Auditoria d'UX del 16/11/2026 (M6): posava «Captura actual 19:20» a les 20:23.
  it('si l\'última imatge és vella, no en diu «ara» enlloc', () => {
    setup(3, { frameTimes: PAST, nowSec: NOW_S + 63 * 60 });
    expect(screen.getByText('FA 63 MIN')).toBeInTheDocument();
    expect(inTrack('ARA')).toBe(false);
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(NOW_S)}, fa 63 min`);
  });

  // Provat al mòbil (v3.64.0): «IMATGE DE FA 42 MIN» saltava a dues línies i empenyia l'hora.
  it('l\'etiqueta no pot saltar de línia en cap idioma', () => {
    const expected = { ca: 'FA 117 MIN', es: 'HACE 117 MIN', en: '117 MIN AGO', fr: 'IL Y A 117 MIN' } as const;
    for (const [lang, text] of Object.entries(expected)) {
      changeLanguage(lang as Language);
      const { unmount } = setup(3, { frameTimes: PAST, nowSec: NOW_S + 117 * 60 });
      expect(screen.getByText(text).className).toMatch(/truncate.*whitespace-nowrap/);
      unmount();
    }
  });
});

describe('RadarPlaybackControls — la pluja del lloc', () => {
  const rain = (dbz: number, mmPerHour: number, snow = false) => ({ dbz, mmPerHour, snow });

  it('una columna per imatge llegida, amb el color de la llegenda; les que falten no es donen per seques', () => {
    setup(3, { placeRain: [rain(0, 0), rain(32, 3.6), null, rain(50, 48.6), rain(20, 0.65), null, null] });
    const columns = [...screen.getByTestId('radar-track').querySelectorAll<HTMLElement>('[data-column]')];
    expect(columns.map((c) => Number(c.dataset.column))).toEqual([0, 1, 3, 4]);
    expect(columns[1].style.background).toBe('rgb(8, 115, 5)'); // 30-35 dBZ a la paleta NEXRAD
    expect(columns[2].style.height).toBe('100%');
    // Les projectades, més clares.
    expect([columns[2].style.opacity, columns[3].style.opacity]).toEqual(['1', '0.72']);
  });

  it('diu el valor de l\'hora que es veu, també al lector de pantalla', () => {
    const { unmount } = setup(1, { placeRain: [null, rain(32, 3.64)] });
    // «≈»: és una estimació. El lector de pantalla no llegeix el signe igual a tot arreu, i diu «uns».
    expect(screen.getByText('≈ 3,6 mm/h')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[1])}, fa 22 min, al lloc, uns 3,6 mm/h`);
    unmount();
    setup(1, { placeRain: [null, rain(0, 0)] });
    expect(screen.getByText(CA.timeBarDry)).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[1])}, fa 22 min, al lloc, ${CA.timeBarDry}`);
  });

  it('amb el mapa mogut, diu que el valor és el del centre', () => {
    setup(1, { placeRain: [null, rain(32, 3.64)], atPlace: false });
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[1])}, fa 22 min, al centre del mapa, uns 3,6 mm/h`);
  });

  it('si és neu, ho diu: amb el dibuix al valor, al lector de pantalla i al capdamunt de les columnes', () => {
    const placeRain = [rain(20, 0.65), rain(24, 1.16, true), rain(0, 0, true), rain(28, 2.05, true)];
    const { unmount } = setup(1, { placeRain });
    expect(screen.getByTestId('time-bar-snow')).toBeInTheDocument();
    // En cm, com la neu a tota l'app: 1,16 mm d'aigua fan 0,8 cm.
    expect(screen.getByText('≈ 0,8 cm/h')).toBeInTheDocument();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[1])}, fa 22 min, al lloc, neu, uns 0,8 cm/h`);
    const columns = [...screen.getByTestId('radar-track').querySelectorAll<HTMLElement>('[data-column]')];
    // La seca no és nevada, encara que el píxel porti la marca.
    expect(columns.map((c) => c.dataset.snow ?? '')).toEqual(['', 'true', '', 'true']);
    // El color és el del mapa, que no distingeix la neu.
    expect(columns[1].style.background).toBe('rgb(0, 255, 0)');
    unmount();
    setup(0, { placeRain });
    expect(screen.queryByTestId('time-bar-snow')).toBeNull();
    expect(slider()).toHaveAttribute('aria-valuetext', `${hhmm(PAST[0])}, fa 32 min, al lloc, uns 0,7 mm/h`);
  });

  it('en els quatre idiomes', () => {
    for (const [lang, word] of Object.entries({ ca: 'neu, uns', es: 'nieve, unos', en: 'snow, about', fr: 'neige, environ' })) {
      changeLanguage(lang as Language);
      const { unmount } = setup(3, { placeRain: [null, null, null, rain(24, 1.16, true)], atPlace: false });
      expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toMatch(new RegExp(`, ${word} 0[,.]8 cm/h$`));
      unmount();
    }
  });

  it('la calamarsa no dona xifres que no són reals', () => {
    setup(0, { placeRain: [rain(62, 273)] });
    expect(screen.getByText('>100 mm/h')).toBeInTheDocument();
    expect(slider().getAttribute('aria-valuetext')).toMatch(/al lloc, >100 mm\/h$/);
    cleanup();
    setup(0, { placeRain: [rain(62, 273, true)] });
    expect(screen.getByText('>70 cm/h')).toBeInTheDocument();
  });

  // Little Rock, 22/12/2026: 40 dBZ, 11,5 mm/h.
  it('a partir de 10 mm/h, sense decimals', () => {
    setup(0, { placeRain: [rain(40, 11.53)] });
    expect(screen.getByText('≈ 12 mm/h')).toBeInTheDocument();
  });

  it('sense lectura no en diu res', () => {
    setup(1, { placeRain: [null, null] });
    expect(screen.queryByText(CA.timeBarDry)).toBeNull();
    expect(screen.queryByText(/mm\/h/)).toBeNull();
  });
});

describe('RadarPlaybackControls — moure\'s', () => {
  it('és un control lliscant amb nom, de la primera imatge a l\'última projectada', () => {
    const { onSeek } = setup(1);
    expect(slider()).toHaveAttribute('min', '0');
    expect(slider()).toHaveAttribute('max', '6');
    expect(slider()).toHaveValue('1');
    fireEvent.change(slider(), { target: { value: '0' } });
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it('l\'hora i el control són dins la zona que s\'arrossega', () => {
    setup(1);
    const scrubber = screen.getByTestId('radar-scrubber');
    expect(scrubber.contains(slider())).toBe(true);
    expect(scrubber.contains(screen.getByText(hhmm(PAST[1])))).toBe(true);
  });

  it('arrossegar el dit va passant per les imatges, sense repetir-ne cap', () => {
    const { onSeek } = setup(3, { frameTimes: PAST });
    const scrubber = screen.getByTestId('radar-scrubber');
    vi.spyOn(scrubber, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 300, top: 0, right: 400, bottom: 64, height: 64, x: 100, y: 0, toJSON: () => ({}) });
    const at = (clientX: number) => ({ clientX, pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerDown(scrubber, at(100)); // l'esquerra: la primera
    fireEvent.pointerMove(scrubber, at(105)); // encara la primera
    fireEvent.pointerMove(scrubber, at(260)); // passat el mig: la tercera columna
    fireEvent.pointerMove(scrubber, at(450)); // passat la dreta: l'última
    fireEvent.pointerUp(scrubber, at(450));
    fireEvent.pointerMove(scrubber, at(100)); // ja no arrossega
    expect(onSeek.mock.calls.map((c) => c[0])).toEqual([0, 2, 3]);
  });

  it('amb una sola imatge (o cap) no hi ha control', () => {
    const { unmount } = setup(0, { frameTimes: [NOW_S], nowIndex: 0 });
    expect(screen.queryByRole('slider')).toBeNull();
    unmount();
    setup(0, { frameTimes: [], nowIndex: -1 });
    expect(screen.getByText('--:--')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CA.btnPlay })).toBeDisabled();
  });
});
