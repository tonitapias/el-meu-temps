// src/components/RadarRealityBanner.test.tsx
// L'avís de pluja que la previsió no té: "s'ha avançat" (amb l'hora que l'esperava) o "no prevista" (amb l'extensió).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { RadarRealityStatus } from '../hooks/useRadarRealityCheck';

const status = vi.hoisted(() => ({ value: null as unknown as RadarRealityStatus }));
vi.mock('../hooks/useRadarRealityCheck', () => ({ useRadarRealityCheck: () => status.value }));

import RadarRealityBanner from './RadarRealityBanner';

const radar = (radarMmPerHour: number, rainFraction: number | null, hasDiscrepancy = true, confirmed = false): RadarRealityStatus =>
    ({ radarDbz: 30, radarMmPerHour, rainFraction, confirmed, hasDiscrepancy });

// Sant Feliu Sasserra, 18-11-2026 a les 23:13 (AROME HD).
const RAIN_AT_1 = [
    { time: '2026-11-18T23:00', precip: 0 },
    { time: '2026-11-19T00:00', precip: 0.1 },
    { time: '2026-11-19T01:00', precip: 4 },
    { time: '2026-11-19T02:00', precip: 6 }
];
const DRY = RAIN_AT_1.map((h) => ({ ...h, precip: 0 }));

beforeEach(() => {
    status.value = radar(2.7, 1);
});

describe('RadarRealityBanner', () => {
    it("la previsió l'esperava més tard: s'ha avançat, amb l'hora (la 01:00) i sense parlar de ruixats", () => {
        render(<RadarRealityBanner lat={41.95} lon={2.02} modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="ca" />);
        expect(screen.getByText("La pluja s'ha avançat")).toBeTruthy();
        expect(screen.getByText("Segons el radar, aquí ja plou amb intensitat de feble a moderada. La previsió no l'esperava fins cap a la 01:00.")).toBeTruthy();
    });

    it("amb una hora que no és la 1: 'les'", () => {
        const at3 = RAIN_AT_1.map((h) => ({ ...h, precip: h.time.endsWith('T02:00') ? 6 : 0 }));
        status.value = radar(11.5, 1);
        render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={at3} lang="ca" />);
        expect(screen.getByText("Segons el radar, aquí ja plou amb intensitat de moderada a forta. La previsió no l'esperava fins cap a les 02:00.")).toBeTruthy();
    });

    it('sense pluja prevista: no prevista, i si és aïllada, un ruixat local', () => {
        status.value = radar(0.8, 0.05);
        render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" />);
        expect(screen.getByText('Pluja no prevista')).toBeTruthy();
        expect(screen.getByText("Segons el radar, aquí plou de manera feble, però la previsió no n'esperava en les properes hores. Sembla un ruixat local i podria durar poc.")).toBeTruthy();
    });

    it('sense pluja prevista i amb pluja a tot el voltant: zona àmplia; entremig, res', () => {
        const { rerender } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" />);
        expect(screen.getByText(/en les properes hores\. La pluja cobreix una zona àmplia al voltant\.$/)).toBeTruthy();
        status.value = radar(2.7, 0.45);
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" />);
        expect(screen.getByText(/en les properes hores\.$/)).toBeTruthy();
    });

    it('sense discrepància, res', () => {
        status.value = radar(2.7, 1, false);
        const { container } = render(<RadarRealityBanner modelMmPerHourNow={1} forecastHours={RAIN_AT_1} lang="ca" />);
        expect(container.innerHTML).toBe('');
    });

    it('els altres idiomes', () => {
        const { rerender } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="es" />);
        expect(screen.getByText('Según el radar, aquí ya llueve con intensidad de débil a moderada. La previsión no la esperaba hasta cerca de la 01:00.')).toBeTruthy();
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="en" />);
        expect(screen.getByText("According to radar, light to moderate rain is already falling here. The forecast didn't expect it until around 01:00.")).toBeTruthy();
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="fr" />);
        expect(screen.getByText('Pluie non prévue')).toBeTruthy();
        expect(screen.getByText("Selon le radar, il pleut faiblement à modérément ici, mais la prévision n'en attendait pas dans les prochaines heures. La pluie couvre une large zone alentour.")).toBeTruthy();
    });

    // Contra pluviòmetres, quan el radar passa de 4 mm/h en cauen més de 4 l'11 % de les vegades a Europa (radarReality.ts).
    it("per sobre de 4 mm/h no assegura que sigui forta: diu de moderada a forta, en els quatre idiomes", () => {
        status.value = radar(11.5, 0.45);
        const expected = {
            ca: "Segons el radar, aquí plou amb intensitat de moderada a forta, però la previsió no n'esperava en les properes hores.",
            es: 'Según el radar, aquí llueve con intensidad de moderada a fuerte, aunque la previsión no esperaba lluvia en las próximas horas.',
            en: 'According to radar, moderate to heavy rain is falling here, but the forecast expected none in the next few hours.',
            fr: "Selon le radar, il pleut modérément à fortement ici, mais la prévision n'en attendait pas dans les prochaines heures."
        } as const;
        for (const lang of ['ca', 'es', 'en', 'fr'] as const) {
            const { unmount } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang={lang} />);
            expect(screen.getByText(expected[lang])).toBeTruthy();
            unmount();
        }
    });

    // Pica d'Estats, 23/11/2026: a -8 °C i nevant, els avisos del radar parlaven de pluja.
    it('si el que cau és neu, parla de neu', () => {
        const { rerender } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="ca" kind="snow" />);
        expect(screen.getByText("La neu s'ha avançat")).toBeTruthy();
        expect(screen.getByText("Segons el radar, aquí ja neva amb intensitat de feble a moderada. La previsió no l'esperava fins cap a la 01:00.")).toBeTruthy();
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" kind="snow" />);
        expect(screen.getByText('Neu no prevista')).toBeTruthy();
        expect(screen.getByText("Segons el radar, aquí neva amb intensitat de feble a moderada, però la previsió no n'esperava en les properes hores. La neu cobreix una zona àmplia al voltant.")).toBeTruthy();
        expect(screen.queryByText(/pluja/i)).toBeNull();
    });

    it('si pot ser qualsevol de les dues, ho diu (en cada idioma)', () => {
        const { rerender } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" kind="mixed" />);
        expect(screen.getByText('Pluja o neu no previstes')).toBeTruthy();
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="en" kind="mixed" />);
        expect(screen.getByText('Rain or snow has come early')).toBeTruthy();
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={RAIN_AT_1} lang="fr" kind="snow" />);
        expect(screen.getByText('La neige est en avance')).toBeTruthy();
    });

    // La icona de la targeta d'Ara: només amb la pluja confirmada (dues imatges) i que la previsió no té.
    it('passa a la targeta la pluja confirmada que la previsió no té; si no, null', () => {
        const onReading = vi.fn();
        status.value = radar(2.7, 0.1, true, true);
        const { rerender, unmount } = render(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" onReading={onReading} />);
        expect(onReading).toHaveBeenLastCalledWith({ mmPerHour: 2.7, rainFraction: 0.1 });

        status.value = radar(2.7, 0.1, true, false);
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" onReading={onReading} />);
        expect(onReading).toHaveBeenLastCalledWith(null);

        status.value = radar(2.7, 0.1, false, true);
        rerender(<RadarRealityBanner modelMmPerHourNow={1} forecastHours={DRY} lang="ca" onReading={onReading} />);
        expect(onReading).toHaveBeenLastCalledWith(null);

        status.value = radar(2.7, 0.1, true, true);
        rerender(<RadarRealityBanner modelMmPerHourNow={0} forecastHours={DRY} lang="ca" onReading={onReading} />);
        expect(onReading).toHaveBeenLastCalledWith({ mmPerHour: 2.7, rainFraction: 0.1 });
        unmount();
        expect(onReading).toHaveBeenLastCalledWith(null);
    });

});
