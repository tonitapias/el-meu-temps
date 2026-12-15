// src/services/weatherApi.ts
import * as Sentry from "@sentry/react";
import { ZodType, ZodTypeDef } from "zod"; 
import { WeatherResponseSchema, AirQualitySchema } from "../schemas/weatherSchema";
import { WeatherData, AirQualityData } from "../types/weather";
import { fetchWithTimeout } from "../utils/networkUtils";

import {
    OPEN_METEO_FORECAST_URL,
    API_TIMEOUT_DEFAULT,
    API_FORECAST_TIMEOUT,
    API_RETRY_DELAYS_MS,
    API_FORECAST_DAYS,
    API_PRIMARY_MODEL,
    API_COMPARISON_MODELS,
    PARAMS_CURRENT,
    PARAMS_HOURLY,
    PARAMS_DAILY,
    PARAMS_DAILY_COMPARISON,
    PARAMS_AQI_CURRENT,
    PARAMS_AQI_HOURLY,
    REGIONAL_HD_CURRENT,
    REGIONAL_HD_HOURLY
} from "../constants/apiConfig";
import type { RegionalModel } from "../constants/regionalModels";
import { mergeComparisonForecast } from "../utils/comparisonForecast";

const BASE_URL = OPEN_METEO_FORECAST_URL;
const AIR_QUALITY_URL = import.meta.env.VITE_API_AQI_BASE || "https://air-quality-api.open-meteo.com/v1/air-quality";
const TIMEOUT_MS = Number(import.meta.env.VITE_API_TIMEOUT) || API_TIMEOUT_DEFAULT;
// En producció VITE_API_TIMEOUT surt d'un secret de GitHub (deploy.yml): si mai és més llarg, mana aquell.
const FORECAST_TIMEOUT_MS = Math.max(API_FORECAST_TIMEOUT, TIMEOUT_MS);

// Resposta HTTP no correcta. El missatge és el de sempre ("Server Error: 503", "API Error: 429 ..."); l'estat va a part
// perquè fetchWithRetry decideixi si val la pena reintentar.
class HttpStatusError extends Error {
    readonly status: number;
    constructor(status: number, statusText: string) {
        super(status >= 500 ? `Server Error: ${status}` : `API Error: ${status} ${statusText}`);
        this.status = status;
    }
}

// Temps d'espera esgotat (l'AbortController de fetchWithTimeout). Pel nom i no per `instanceof Error`: el fetch rebutja
// amb un DOMException, que no sempre és un Error del mateix context (a jsdom, per exemple, no ho és).
const isAbortError = (err: unknown): boolean =>
    typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';

// Es reintenta un 5xx (503 = Open-Meteo saturat per a tothom) o una caiguda de xarxa ("Failed to fetch"). No es
// reintenta un 4xx: el 429 és la quota d'Open-Meteo per IP, i reintentar-lo només en gasta més (cada error també hi
// compta); un 400 tornaria igual. Tampoc un intent que s'ha quedat sense temps: el servidor és lent, i tallar-lo per
// tornar-lo a demanar no arriba mai a la resposta (per això cada petició ja té un temps d'espera llarg).
const isRetriable = (err: unknown): boolean => {
    if (err instanceof HttpStatusError) return err.status >= 500;
    return !isAbortError(err);
};

const fetchWithRetry = async (url: string, contextTag: string, timeoutMs = TIMEOUT_MS): Promise<Response> => {
    const retries = API_RETRY_DELAYS_MS.length;
    for (let i = 0; i <= retries; i++) {
        try {
            const response = await fetchWithTimeout(url, timeoutMs);

            if (!response.ok) {
                 Sentry.addBreadcrumb({
                    category: 'http-error',
                    message: `HTTP Error ${response.status} en ${contextTag}`,
                    level: 'error',
                    data: { status: response.status, url: url }
                 });

                 throw new HttpStatusError(response.status, response.statusText);
            }

            return response;
        } catch (err: unknown) {
            if (i === retries || !isRetriable(err)) {
                const isTimeout = isAbortError(err);
                const errorType = isTimeout ? 'network_timeout' : 'network_critical';
                const errorMessage = err instanceof Error ? err.message : String(err);

                console.error(`❌ Error fatal (${contextTag}) després de ${i + 1} intents`, err);

                Sentry.captureException(err instanceof Error ? err : new Error(errorMessage), {
                    tags: {
                        service: 'weather_api',
                        type: errorType,
                        context: contextTag,
                        ...(err instanceof HttpStatusError ? { http_status: String(err.status) } : {})
                    },
                    extra: {
                        full_url: url,
                        attempts: i + 1,
                        is_timeout: isTimeout
                    }
                });
                throw err;
            }

            console.warn(`⚠️ Intent ${i + 1} fallit (${contextTag}). Reintentant...`);
            Sentry.addBreadcrumb({
                category: "network-retry",
                message: `Retry ${i + 1}/${retries} for ${contextTag}`,
                level: "warning",
                data: { error: String(err) }
            });

            await new Promise(resolve => setTimeout(resolve, API_RETRY_DELAYS_MS[i]));
        }
    }
    throw new Error("Unexpected retry loop exit");
};

const normalizeModelKeys = <T = unknown>(data: unknown): T => {
    if (!data || typeof data !== 'object') return data as T;
    
    const processObject = (obj: unknown): unknown => {
        if (!obj || typeof obj !== 'object') return obj;
        const typedObj = obj as Record<string, unknown>;
        const newObj: Record<string, unknown> = {};
        
        Object.keys(typedObj).forEach(key => {
            const value = typedObj[key];
            if (Array.isArray(value)) {
                newObj[key] = value.map(v => 
                    (v === null || v === undefined || Number.isNaN(v) || v === "") ? null : v
                );
            } else {
                newObj[key] = value;
            }
        });

        Object.keys(newObj).forEach(key => {
            if (key.endsWith('_best_match')) {
                const baseKey = key.replace('_best_match', '');
                if (newObj[baseKey] === undefined) {
                    newObj[baseKey] = newObj[key];
                }
            }
        });
        return newObj;
    };

    const weatherData = data as Record<string, unknown>;
    const normalized = { ...weatherData };

    if (normalized.current) normalized.current = processObject(normalized.current);
    if (normalized.hourly) normalized.hourly = processObject(normalized.hourly);
    if (normalized.daily) normalized.daily = processObject(normalized.daily);

    return normalized as T;
};

const validateData = <T>(schema: ZodType<T, ZodTypeDef, unknown>, data: unknown, context: string): T => {
    const cleanData = normalizeModelKeys<unknown>(data);
    const result = schema.safeParse(cleanData);
    
    if (!result.success) {
        console.error(`❌ Zod Validation Error (${context}):`, result.error);
        
        const validationError = new Error(`Critical Schema Validation Failed in ${context}`);
        Sentry.captureException(validationError, {
            tags: { type: 'schema_validation_fatal' },
            extra: { 
                zodError: result.error.format(),
                rawKeys: typeof data === 'object' && data !== null ? Object.keys(data as object) : 'not-object'
            }
        });
        
        throw validationError;
    }
    
    return result.data;
};

// 1. Funció Principal
// [FIX PRECISIÓ] Ja NO demanem temperature_unit a l'API: sempre Celsius (com AROME, i com
// el valor per defecte d'Open-Meteo). La conversió C→F es fa NOMÉS a formatTemp(), en un sol
// lloc, per a totes les fonts (base i AROME) i tots els camps (main/max/min/apparent).
// `unit` es manté al paràmetre només per traçabilitat al breadcrumb de Sentry.
// Dues peticions (vegeu API_PRIMARY_MODEL): el model principal amb totes les variables i els quatre de comparació amb
// només el que se'n fa servir, que es tornen a ajuntar abans de validar. Surten alhora i Open-Meteo les serveix en
// ordre. Si falla la principal, falla la càrrega, com sempre. Si falla només la de comparació (fetchWithRetry ja l'ha
// reportada a Sentry), la previsió surt igualment, sense comparar models, i la cache la torna a provar aviat.
export const getWeatherData = async (lat: number, lon: number, unit: 'C' | 'F'): Promise<WeatherData> => {
    Sentry.addBreadcrumb({
        category: 'api-call',
        message: 'Requesting MAIN Weather Data',
        level: 'info',
        data: { lat, lon, unit }
    });

    const common = {
        latitude: lat.toString(),
        longitude: lon.toString(),
        timezone: "auto",
        wind_speed_unit: "kmh",
        precipitation_unit: "mm",
        forecast_days: API_FORECAST_DAYS
    };
    const primaryParams = new URLSearchParams({
        ...common,
        current: PARAMS_CURRENT.join(','),
        hourly: PARAMS_HOURLY.join(','),
        daily: PARAMS_DAILY.join(','),
        models: API_PRIMARY_MODEL
    });
    const comparisonParams = new URLSearchParams({
        ...common,
        hourly: PARAMS_HOURLY.join(','),
        daily: PARAMS_DAILY_COMPARISON.join(','),
        models: API_COMPARISON_MODELS
    });

    const primaryPromise = fetchWithRetry(`${BASE_URL}?${primaryParams.toString()}`, 'getWeatherData', FORECAST_TIMEOUT_MS)
        .then(response => response.json() as Promise<unknown>);
    const comparisonPromise = fetchWithRetry(`${BASE_URL}?${comparisonParams.toString()}`, 'getWeatherData:comparison', FORECAST_TIMEOUT_MS)
        .then(response => response.json() as Promise<unknown>)
        .catch((): null => null);

    const primaryRaw = await primaryPromise;
    const comparisonRaw = await comparisonPromise;

    return validateData<WeatherData>(WeatherResponseSchema, mergeComparisonForecast(primaryRaw, comparisonRaw), 'getWeatherData');
};

// 2. Funció Qualitat Aire

// Els contaminants que, a l'aire real, mai no són exactament 0 tots alhora.
const BLANK_AQI_POLLUTANTS = ['pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone'] as const;

/**
 * Passada buida del CAMS: PM2.5, PM10, NO₂ i O₃ exactament a 0 alhora, que a l'aire real no passa mai (el 15 de desembre
 * de 2026 a les 9 h, el CAMS global hi donava com a mínim 2 µg/m³ d'ozó i 7,5 de PM2.5 a Barcelona, Madrid, París, Girona
 * i Lleida; un sol contaminant a 0, com l'ozó de nit en un carrer amb trànsit, sí que pot ser real).
 * Un valor que no arriba (null) no compta: això ja surt com a «--» o N/D.
 */
const isBlankAirQuality = (data: AirQualityData): boolean => {
    const current = data.current;
    return !!current && BLANK_AQI_POLLUTANTS.every(key => current[key] === 0);
};

const requestAirQuality = async (lat: number, lon: number, domain?: 'cams_global'): Promise<AirQualityData> => {
    const params = new URLSearchParams({
        latitude: lat.toString(),
        longitude: lon.toString(),
        current: PARAMS_AQI_CURRENT.join(','),
        hourly: PARAMS_AQI_HOURLY.join(','),
        timezone: "auto"
    });
    if (domain) params.set('domains', domain);
    const contextTag = domain ? 'getAirQualityData:global' : 'getAirQualityData';

    const response = await fetchWithRetry(`${AIR_QUALITY_URL}?${params.toString()}`, contextTag);
    const rawData: unknown = await response.json();

    return validateData<AirQualityData>(AirQualitySchema, rawData, contextTag);
};

/**
 * A Europa, Open-Meteo dona el CAMS Europa (0,1°), i de vegades en publica una passada sencera a zeros: el desembre de
 * 2026, des del dia 14 a la 01:00, l'índex, les partícules, el NO₂ i l'O₃ eren 0 a tot Europa i a totes les hores de la
 * passada, i el giny deia «AQI 0 · Bona» a Barcelona quan el CAMS global hi donava 46 (moderada). Amb una passada buida
 * es demana el CAMS global (0,4°, sense pol·len ni amoníac, que són només europeus i el modal ja amaga quan no hi
 * són). Si també ve buit, es rebutja com qualsevol fallada: el giny diu N/D, mai una bona qualitat inventada.
 */
export const getAirQualityData = async (lat: number, lon: number): Promise<AirQualityData> => {
    Sentry.addBreadcrumb({
        category: 'api-call',
        message: 'Requesting AIR QUALITY Data',
        level: 'info',
        data: { lat, lon }
    });

    const data = await requestAirQuality(lat, lon);
    if (!isBlankAirQuality(data)) return data;

    Sentry.addBreadcrumb({
        category: 'api-call',
        message: 'AIR QUALITY blank (all pollutants at 0): retrying with CAMS global',
        level: 'warning',
        data: { lat, lon }
    });
    const global = await requestAirQuality(lat, lon, 'cams_global');
    if (!isBlankAirQuality(global)) return global;

    throw new Error('Air quality data is blank (all pollutants at 0)');
};

// 3. Funció Model Regional d'Alta Resolució (AROME / ICON-D2 / HRRR / HRDPS)
// [NETEJA] Abans nomia's getAromeData i cridava sempre AROME_MODELS_LIST: generalitzat
// per acceptar qualsevol RegionalModel del registre (constants/regionalModels.ts).
// [FIX PRECISIÓ] Abans confiàvem en els valors per defecte d'Open-Meteo per a
// wind_speed_unit/precipitation_unit (que avui coincideixen amb "kmh"/"mm"). Ara els
// fixem explícitament, igual que a getWeatherData, perquè si Open-Meteo canvia mai el seu
// valor per defecte, el model regional ("local") no acabi en unitats diferents de la resta
// de fonts sense que cap tipus ni Zod ho detecti. Temperatura ja era Celsius per defecte.
export const getRegionalHDData = async (lat: number, lon: number, model: RegionalModel): Promise<WeatherData> => {
    Sentry.addBreadcrumb({
        category: 'api-call',
        message: `Requesting Regional HD Data (${model.label})`,
        level: 'info',
        data: { lat, lon, model: model.id }
    });

    const params = new URLSearchParams({
        latitude: lat.toString(),
        longitude: lon.toString(),
        current: REGIONAL_HD_CURRENT.join(','),
        hourly: REGIONAL_HD_HOURLY.join(','),
        minutely_15: "precipitation",
        timezone: "auto",
        wind_speed_unit: "kmh",
        precipitation_unit: "mm",
        models: model.apiModelId
    });

    const response = await fetchWithRetry(`${BASE_URL}?${params.toString()}`, `getRegionalHDData:${model.id}`, FORECAST_TIMEOUT_MS);
    const rawData: unknown = await response.json();

    return validateData<WeatherData>(WeatherResponseSchema, rawData, 'getRegionalHDData');
};