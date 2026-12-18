// src/schemas/weatherSchema.ts
// zod/mini: la mateixa validació que zod amb funcions soltes (z.optional(x) en lloc de x.optional()),
// perquè el paquet final només porti el que fem servir. `z.looseObject` deixa passar les claus no
// declarades (el que abans feia `.passthrough()`).
import * as z from 'zod/mini';

// --- HELPERS DE ROBUSTESA ---
const safeNumber = z.catch(z.nullable(z.coerce.number()), null);
const safeArray = z.catch(z.array(safeNumber), []);
const safeStringArray = z.catch(z.array(z.string()), []);
const optionalArray = z.optional(safeArray);
const optionalNumber = z.optional(safeNumber);

// --- DEFINICIONS BASE ---

// Validador per a dades horàries
export const HourlyDataSchema = z.looseObject({
  time: safeStringArray,
  temperature_2m: safeArray,
  relative_humidity_2m: safeArray,
  apparent_temperature: safeArray,
  precipitation_probability: optionalArray,
  precipitation: safeArray,
  weather_code: safeArray,
  pressure_msl: optionalArray,
  surface_pressure: optionalArray,
  cloud_cover: optionalArray,
  visibility: optionalArray,
  wind_speed_10m: safeArray,
  wind_direction_10m: safeArray,
  wind_gusts_10m: optionalArray,
  uv_index: optionalArray,
  uv_index_clear_sky: optionalArray,
  is_day: optionalArray,
  cape: optionalArray,
  freezing_level_height: optionalArray,
  dew_point_2m: optionalArray,

  // Camps opcionals addicionals per seguretat
  rain: optionalArray,
  showers: optionalArray,
  snowfall: optionalArray,
  cloud_cover_low: optionalArray,
  cloud_cover_mid: optionalArray,
  cloud_cover_high: optionalArray,
});

// Validador per a dades diàries
export const DailyDataSchema = z.looseObject({
  time: safeStringArray,
  weather_code: safeArray,
  temperature_2m_max: safeArray,
  temperature_2m_min: safeArray,
  sunrise: safeStringArray,
  sunset: safeStringArray,
  uv_index_max: optionalArray,
  uv_index_clear_sky_max: optionalArray,
  daylight_duration: optionalArray,
  sunshine_duration: optionalArray,
  shortwave_radiation_sum: optionalArray,
  precipitation_sum: optionalArray,
  precipitation_probability_max: optionalArray,
  wind_speed_10m_max: optionalArray,
  wind_gusts_10m_max: optionalArray,
  wind_direction_10m_dominant: optionalArray,
  apparent_temperature_max: optionalArray,
  apparent_temperature_min: optionalArray,

  // Addicionals
  rain_sum: optionalArray,
  showers_sum: optionalArray,
  snowfall_sum: optionalArray,
  precipitation_hours: optionalArray,
});

// Validador per a dades actuals
export const CurrentDataSchema = z.looseObject({
  time: z.optional(z.string()),
  interval: optionalNumber,
  temperature_2m: safeNumber,
  relative_humidity_2m: safeNumber,
  apparent_temperature: optionalNumber,
  is_day: optionalNumber,
  precipitation: optionalNumber,
  weather_code: safeNumber,
  cloud_cover: optionalNumber,
  pressure_msl: optionalNumber,
  surface_pressure: optionalNumber,
  wind_speed_10m: safeNumber,
  wind_direction_10m: safeNumber,
  wind_gusts_10m: optionalNumber,
  visibility: optionalNumber,

  // Addicionals
  cloud_cover_low: optionalNumber,
  cloud_cover_mid: optionalNumber,
  cloud_cover_high: optionalNumber,
  uv_index: optionalNumber,
});

// Validador Minut a Minut (AROME) - AFEGIT
export const Minutely15Schema = z.optional(z.object({
    time: safeStringArray,
    precipitation: safeArray
}));

const optionalUnits = z.optional(z.record(z.string(), z.string()));

// --- ESQUEMA PRINCIPAL DE RESPOSTA METEOROLÒGICA ---
export const WeatherResponseSchema = z.looseObject({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.optional(z.string()),
  timezone_abbreviation: z.optional(z.string()), // Afegit
  generationtime_ms: z.optional(z.number()),     // Afegit
  utc_offset_seconds: z.optional(z.number()),    // Afegit
  elevation: z.optional(z.number()),             // Afegit

  current: z.optional(CurrentDataSchema),
  hourly: z.optional(HourlyDataSchema),
  daily: z.optional(DailyDataSchema),
  minutely_15: Minutely15Schema,                 // Afegit

  current_units: optionalUnits,
  hourly_units: optionalUnits,
  daily_units: optionalUnits,
});

// --- ESQUEMA QUALITAT DE L'AIRE ---
// Validador per a l'evolució horària (AqiModal): mateixos camps que PARAMS_AQI_HOURLY.
export const AirQualityHourlySchema = z.looseObject({
  time: safeStringArray,
  european_aqi: optionalArray,
  pm10: optionalArray,
  pm2_5: optionalArray,
  nitrogen_dioxide: optionalArray,
  ozone: optionalArray,
  sulphur_dioxide: optionalArray,
});

export const AirQualitySchema = z.looseObject({
  latitude: z.number(),
  longitude: z.number(),
  current: z.optional(z.looseObject({ // Fem el bloc sencer opcional per si falla
    time: z.optional(z.string()),
    european_aqi: optionalNumber,
    us_aqi: optionalNumber,
    pm10: optionalNumber,
    pm2_5: optionalNumber,
    nitrogen_dioxide: optionalNumber,
    ozone: optionalNumber,
    sulphur_dioxide: optionalNumber,
    // Subíndexs europeus de cada contaminant (el color de les barres del giny de Qualitat de l'aire).
    european_aqi_pm2_5: optionalNumber,
    european_aqi_pm10: optionalNumber,
    european_aqi_nitrogen_dioxide: optionalNumber,
    european_aqi_ozone: optionalNumber,
    // Camps addicionals per al desglossament complet d'AqiModal (ja arribaven com a claus
    // no declarades de l'objecte obert, però sense tipar — PARAMS_AQI_CURRENT ja els demanava).
    dust: optionalNumber,
    ammonia: optionalNumber,
    alder_pollen: optionalNumber,
    birch_pollen: optionalNumber,
    grass_pollen: optionalNumber,
    mugwort_pollen: optionalNumber,
    olive_pollen: optionalNumber,
    ragweed_pollen: optionalNumber,
  })),
  hourly: z.optional(AirQualityHourlySchema),
});

// EXPORTEM ELS TIPUS INFERITS (La màgia de Zod)
export type WeatherCurrent = z.infer<typeof CurrentDataSchema>;
export type WeatherHourly = z.infer<typeof HourlyDataSchema>;
export type WeatherDaily = z.infer<typeof DailyDataSchema>;
export type AirQualityData = z.infer<typeof AirQualitySchema>;
export type WeatherApiResponse = z.infer<typeof WeatherResponseSchema>;
