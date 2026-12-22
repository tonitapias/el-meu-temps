// src/utils/freezingLevelBlend.ts
// Isoterma 0 °C a la zona de l'AROME HD (França, Catalunya i bona part de la península) i a les de MeteoSwiss i GeoSphere
// (més avall): la mitjana de la de la sèrie principal i la de GFS, que ja arriba a la petició de comparació (vegeu
// API_COMPARISON_MODELS). La cota de neu, les icones, la neu acumulada i el text de la IA en surten (tots llegeixen
// `hourly.freezing_level_height`).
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
// ZONA DE METEOSWISS (Suïssa i els Alps del voltant): la mitjana també, i aquí sí que inclou les hores on la isoterma és
// la del model regional (ICON-CH2, 2 km, els cinc primers dies); la resta d'hores són d'ICON, com a l'AROME HD.
// VERIFICAT (des. 2026) amb SwissMetNet, 138 estacions, els dos hiverns amb ICON-CH2 a l'arxiu (2025-26 i 2026-27 fins
// al 20-12), 60.194 hores amb precipitació i les mateixes tres veritats:
//   - hores d'ICON-CH2: CSI +0,009 [+0,004, +0,013] (Tw <= 0,5 °C), +0,010 (Tw <= 0 °C), +0,008 [+0,000, +0,015] (sensors);
//     neu no vista 2.695 → 2.528 hores i falsa neu 613 → 577. Millora tots dos hiverns amb les tres veritats; el guany és
//     al terreny obert i a les valls mitjanes, no a les valls fondes;
//   - hores d'ICON (icon_seamless): +0,039 [+0,032, +0,047], com al Pirineu;
//   - descartats: ICON-CH1 d'1 km (-0,003), ICON-D2 (-0,036) i un marge més gran a les valls fondes (hi guanya amb fred
//     estancat i hi perd al març; el que es tria un hivern no serveix a l'altre). LÍMIT: al fons de les valls fondes ICON-CH2
//     fa +0,6 °C massa a 2 m quan neva i no hi veu el fred (Sion). Informe i scripts: meteoai-verificacio/cota-neu/alps-2026-12.
//
// ZONA DE GEOSPHERE (Àustria al nord de 47,2° N i a l'est de 10,8° E: Innsbruck, Salzburg, Linz, Viena): C-LAEF no
// publica isoterma i la sèrie hi porta la d'ICON (best_match = icon_seamless, comprovat). VERIFICAT (des. 2026) amb les
// estacions TAWES de GeoSphere Austria, 102 a la zona, dos hiverns (2025-26 i 2026-27 fins al 21-12), mateixes veritats:
//   - CSI +0,023 [+0,011, +0,036] (Tw <= 0,5 °C), +0,025 [+0,013, +0,039] (Tw <= 0 °C), +0,043 [+0,015, +0,070]
//     (sensors); neu no vista 3.316 → 3.015 hores, falsa neu 72 → 77. Guanya als cims i al terreny obert; a les valls
//     fondes (Innsbruck aeroport) no hi canvia res;
//   - el requadre també agafa el sud de Baviera (Munic), Bratislava i la vora oest d'Hongria, sense estacions a l'estudi;
//   - NO a la zona d'ItaliaMeteo (sud d'Àustria, ICON-2I): -0,004 [-0,022, +0,014] en conjunt i -0,044 [-0,074, -0,013]
//     a les valls fondes del Drau i del Gail. Ni a la de CHMI (nord d'Àustria i Txèquia): +0,023 no significatiu amb 14
//     estacions austríaques i cap de txeca. Informe i scripts: meteoai-verificacio/cota-neu/austria-2026-12.
//
// Fora d'aquestes tres zones no es toca: als altres models regionals la isoterma pot ser la seva, i no s'ha verificat.
// A les de l'AROME HD i GeoSphere (que no en publiquen) una hora on el model regional ha escrit la seva isoterma
// (REGIONAL_FREEZING_FLAG_KEY) tampoc. Si a una hora li falta una de les dues isotermes, s'hi posa l'altra (abans, els
// lectors ja passaven a GFS quan faltava la principal).
import { REGIONAL_FREEZING_FLAG_KEY, selectRegionalModel, type RegionalModel } from '../constants/regionalModels';
import type { ExtendedWeatherData } from '../types/weatherLogicTypes';
import { extractValidNum } from './weatherMath';

/** Zones on es fa la mitjana. `regionalHours`: també a les hores on el model regional ha escrit la seva isoterma. */
const BLEND_ZONES: Partial<Record<RegionalModel['id'], { regionalHours: boolean }>> = {
    AROME_HD: { regionalHours: false },
    METEOSWISS: { regionalHours: true },
    GEOSPHERE_AT: { regionalHours: false }
};

const blendZoneAt = (lat: number | null | undefined, lon: number | null | undefined) => {
    const id = selectRegionalModel(lat, lon)?.id;
    return id ? BLEND_ZONES[id] ?? null : null;
};

/** El punt és a la zona de l'AROME HD, de MeteoSwiss o de GeoSphere, on es fa la mitjana. */
export const isFreezingLevelBlendZone = (lat: number | null | undefined, lon: number | null | undefined): boolean =>
    blendZoneAt(lat, lon) !== null;

type NumericSeries = Array<number | null>;

/** Isoterma de cada hora: la mitjana de la principal i la de GFS a les zones de BLEND_ZONES. No muta les dades d'entrada. */
export const injectFreezingLevelBlend = (
    data: ExtendedWeatherData,
    lat: number | null | undefined,
    lon: number | null | undefined
): ExtendedWeatherData => {
    const hourly = data?.hourly as unknown as Record<string, unknown> | undefined;
    const gfs = data?.hourlyComparison?.gfs;
    const zone = blendZoneAt(lat, lon);
    if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(gfs) || !zone) return data;

    const own = Array.isArray(hourly.freezing_level_height) ? (hourly.freezing_level_height as NumericSeries) : [];
    const regionalHours = zone.regionalHours ? undefined : (hourly[REGIONAL_FREEZING_FLAG_KEY] as NumericSeries | undefined);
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
