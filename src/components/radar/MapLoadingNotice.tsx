import { CloudRain, Satellite, Thermometer, Wind } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { rainForecastLegendColors } from '../../utils/rainForecast';
import { surfaceTempLegendGradient } from '../../utils/surfaceTemperature';
import { JET_LEGEND, jetLegendGradient, windLegendGradient } from '../../utils/windField';

export type MapLoadingLayer = 'wind' | 'gusts' | 'jet' | 'temperature' | 'rain' | 'satellite';

// La mateixa escala que la llegenda (radar/RadarLegend.tsx): el vent de 0 a 120 km/h, el jet de JET_LEGEND i la
// temperatura de l'app.
const WIND_GRADIENT = windLegendGradient(120);
const JET_GRADIENT = jetLegendGradient(JET_LEGEND.min, JET_LEGEND.max);
const TEMP_GRADIENT = surfaceTempLegendGradient();
const RAIN_GRADIENT = `linear-gradient(90deg, ${rainForecastLegendColors('dark').join(', ')})`;
// El satèl·lit no té cap escala: el cian del radar.
const SATELLITE_GRADIENT = 'linear-gradient(90deg, #155e75, #67e8f9)';

interface MapLoadingNoticeProps {
  /** La capa que carrega (ja amb el retard de useDelayedFlag), o null. */
  layer: MapLoadingLayer | null;
  /** Què es carrega: «Avui · 21:00» al vent i al satèl·lit, «AROME HD · 21:00» a la temperatura (o null si encara no se sap). */
  detail?: string | null;
}

/**
 * Avís a dalt del mapa mentre el vent, la temperatura, la pluja prevista o el satèl·lit de les 24 h llegeixen una zona o una hora nova: tarda uns segons i,
 * mentrestant, el mapa es queda buit (o amb l'hora d'abans). La llegenda comença plegada, i sense això no es veia
 * que s'estava carregant. Per sota del botó de capes, que en un mòbil estret no hi cap al costat.
 * La barra és l'escala de colors de la capa, i un tros a tota intensitat la recorre mentre carrega: només transform
 * en un element de 3 px, que desapareix amb l'avís; amb «reduir el moviment», quieta.
 */
export function MapLoadingNotice({ layer, detail = null }: MapLoadingNoticeProps) {
  const { t } = useTranslation();
  const temp = layer === 'temperature';
  const satellite = layer === 'satellite';
  const rain = layer === 'rain';
  const text = temp ? t('mapLoadingTemp', 'Carregant la temperatura…')
    : satellite ? t('mapLoadingSatellite', 'Carregant la imatge…')
    : rain ? t('mapLoadingRain', 'Carregant la pluja prevista…')
    : layer === 'gusts' ? t('mapLoadingGusts', 'Carregant les ratxes…')
      : layer === 'jet' ? t('mapLoadingJet', 'Carregant el corrent en jet…')
        : layer === 'wind' ? t('mapLoadingWind', 'Carregant el vent…') : '';
  const Icon = temp ? Thermometer : satellite ? Satellite : rain ? CloudRain : Wind;
  const gradient = temp ? TEMP_GRADIENT : satellite ? SATELLITE_GRADIENT : rain ? RAIN_GRADIENT : layer === 'jet' ? JET_GRADIENT : WIND_GRADIENT;
  return (
    <div
      role="status"
      // De banda a banda i centrat a dins (amb left-1/2, l'avís només podia fer mig mapa d'ample i es partia en dues
      // línies en un mòbil); els marges deixen lliures els botons de zoom.
      className="absolute inset-x-0 top-[calc(max(env(safe-area-inset-top,16px),16px)+72px)] sm:top-[calc(max(env(safe-area-inset-top,16px),16px)+76px)] z-[999] flex justify-center px-14 pointer-events-none"
    >
      {layer && (
        <div
          data-testid="map-loading"
          className="min-w-[176px] max-w-full overflow-hidden rounded-2xl bg-slate-950/90 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.6)] animate-map-loading-in"
        >
          <div className="flex items-center gap-2 pl-2 pr-3.5 py-2">
            <span
              aria-hidden="true"
              className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center ${temp ? 'bg-amber-400/15 text-amber-300' : satellite ? 'bg-cyan-400/15 text-cyan-300' : rain ? 'bg-violet-400/15 text-violet-300' : 'bg-emerald-400/15 text-emerald-300'}`}
            >
              <Icon className="w-4 h-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold leading-tight text-white">{text}</span>
              {detail && <span className="block mt-0.5 text-[11px] leading-tight font-mono text-slate-400">{detail}</span>}
            </span>
          </div>
          <div aria-hidden="true" className="relative h-[3px] overflow-hidden bg-white/5">
            <span className="absolute inset-0 opacity-30" style={{ background: gradient }} />
            <span className="absolute inset-y-0 left-0 w-2/5 animate-map-loading-sweep motion-reduce:hidden" style={{ background: gradient }} />
          </div>
        </div>
      )}
    </div>
  );
}
