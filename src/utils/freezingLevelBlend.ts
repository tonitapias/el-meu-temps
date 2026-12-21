// src/utils/freezingLevelBlend.ts
// Isoterma 0 °C a la zona de l'AROME HD (França, Catalunya i bona part de la península): la mitjana de la de la sèrie
// principal i la de GFS, que ja arriba a la petició de comparació (vegeu API_COMPARISON_MODELS). La cota de neu, les
// icones, la neu acumulada i el text de la IA en surten (tots llegeixen `hourly.freezing_level_height`).
//
// PER QUÈ: l'AROME HD no publica isoterma i la sèrie principal hi porta la d'ICON (best_match = icon_seamless: ICON global
// a 36 de 43 estacions del Pirineu, ICON-EU al Prepirineu, Barcelona i Madrid, ICON-D2 a París). Quan neva amb poc
// marge, la d'ICON es queda a l'altura del relleu del seu model (~1.200-1.500 m al Pirineu) i no baixa cap a les valls:
// quan GFS la posa a 600-900 m, ICON la dona 500-800 m més amunt, i l'app deia pluja on nevava (Vielha, 20-12-2026: 7 cm
// amb la cota a 1.150-1.350 m).
//
// VERIFICAT (des. 2026) amb la XEMA del Meteocat, 40 estacions del Pirineu, cinc hiverns (2022-23 a 2026-27 fins al
// 20-12), 42.684 hores amb precipitació, contra la Historical Forecast API d'Open-Meteo; fase observada pel bulb humit
// de l'estació (neu <= 0,5 °C o <= 0 °C, pluja >= 1,5 °C) i pels sensors de gruix de neu (17 estacions). Amb el mateix
// marge de 300 m (SNOW.FREEZING_BUFFER):
//   - CSI 0,910 → 0,936 (+0,026, IC 95 % per dies [+0,021, +0,032]); +0,023 amb Tw <= 0 °C i +0,016 [+0,010, +0,021]
//     amb els sensors. Millora tots cinc hiverns amb les tres veritats;
//   - neu no vista 1.858 → 1.273 hores, falsa neu 120 → 130;
//   - als 18 aeroports de plana de la zona (METAR, tres hiverns, 575 hores de neu): +0,012 [-0,016, +0,039], falsa neu
//     117 → 139;
//   - el marge triat deixant fora cada hivern queda a 250-400 m segons la veritat: els 300 m continuen bé.
//
// ALTERNATIVES DESCARTADES: GFS sol (Pirineu +0,030, però a la plana +0,001 i hi duplica la falsa neu); pujar el marge a
// 400 m (empitjora els 45 aeroports europeus de la verificació de novembre); un marge que creixi amb la fondària de la
// vall (amb la mitjana no hi afegeix gaire i demana una crida d'elevació); l'isoterma d'AROME o de l'ECMWF calculada per
// nivells (pitjor als aeroports de vall dels Alps, i una petició més). LÍMITS: les valls més fondes amb fred propi (la Seu
// d'Urgell, Sort) continuen sense neu prevista; cap model global no hi veu el fred. Informe i scripts:
// meteoai-verificacio/cota-neu/pirineu-2026-12/hist.
//
// Fora de la zona de l'AROME HD no es toca: als altres models regionals la isoterma pot ser la seva, i no s'ha verificat.
// Una hora on el model regional ha escrit la seva isoterma (REGIONAL_FREEZING_FLAG_KEY) tampoc. Si a una hora li falta
// una de les dues isotermes, s'hi posa l'altra (abans, els lectors ja passaven a GFS quan faltava la principal).
import { REGIONAL_FREEZING_FLAG_KEY, selectRegionalModel } from '../constants/regionalModels';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { extractValidNum } from './weatherMath';

/** El punt és a la zona de l'AROME HD, on es fa la mitjana. */
export const isFreezingLevelBlendZone = (lat: number | null | undefined, lon: number | null | undefined): boolean =>
    selectRegionalModel(lat, lon)?.id === 'AROME_HD';

type NumericSeries = Array<number | null>;

/** Isoterma de cada hora: la mitjana de la principal i la de GFS a la zona de l'AROME HD. No muta les dades d'entrada. */
export const injectFreezingLevelBlend = (
    data: ExtendedWeatherData,
    lat: number | null | undefined,
    lon: number | null | undefined
): ExtendedWeatherData => {
    const hourly = data?.hourly as unknown as Record<string, unknown> | undefined;
    const gfs = data?.hourlyComparison?.gfs;
    if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(gfs) || !isFreezingLevelBlendZone(lat, lon)) return data;

    const own = Array.isArray(hourly.freezing_level_height) ? (hourly.freezing_level_height as NumericSeries) : [];
    const regionalHours = hourly[REGIONAL_FREEZING_FLAG_KEY] as NumericSeries | undefined;
    let changed = false;

    const blended: NumericSeries = (hourly.time as unknown[]).map((_, i) => {
        const mine = extractValidNum(own[i]);
        if (regionalHours?.[i] === 1) return mine;
        const other = extractValidNum(gfs[i]?.freezing_level_height);
        const value = mine === null ? other : other === null ? mine : Math.round((mine + other) / 2);
        if (value !== mine) changed = true;
        return value;
    });

    if (!changed) return data;

    return {
        ...data,
        hourly: { ...data.hourly, freezing_level_height: blended } as ExtendedWeatherData['hourly']
    };
};
