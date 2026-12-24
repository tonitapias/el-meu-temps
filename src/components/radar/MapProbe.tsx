// src/components/radar/MapProbe.tsx
// El punt que deixa un toc al mapa (amb la capa de temperatura o al mapa de vent) i l'etiqueta amb el valor d'allà:
// «8°» amb el model i l'hora, o «23 km/h» amb d'on ve. És un marcador de Mapbox, que el segueix en moure, acostar o
// inclinar el mapa; el contingut el pinta React dins l'element del marcador. Tocar l'etiqueta el treu.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import { ArrowUp } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { readStorage } from '../../utils/safeStorage';
import type { WeatherUnit } from '../../utils/formatters';
import { surfaceTempRgb } from '../../utils/surfaceTemperature';
import { windRgb } from '../../utils/windField';
import { probeMainText, probeSubText, rainPeriodText, type MapProbeValue } from '../../utils/mapProbe';
import { rainForecastColor, type RainForecastTheme } from '../../utils/rainForecast';

interface MapProbeProps {
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  /** Mapa nou (pèrdua de context WebGL): el marcador s'hi torna a posar. */
  webglKey: number;
  point: { lng: number; lat: number };
  /** undefined: encara no es pot llegir (la capa carrega); null: sense dada en aquest punt. */
  value: MapProbeValue | null | undefined;
  formatTime: (sec: number) => string;
  onRemove: () => void;
  /** Els colors de la pluja prevista que porta el mapa. */
  rainTheme?: RainForecastTheme;
}
const DRY_COLOR = '#475569';

const rgb = ([r, g, b]: [number, number, number]) => `rgb(${r}, ${g}, ${b})`;
// Esdeveniments que no han d'arribar al mapa des de l'etiqueta (no el mou, no hi deixa un punt nou ni l'acosta).
const STOPPED = ['mousedown', 'touchstart', 'click', 'dblclick'] as const;

export function MapProbe({ mapRef, webglKey, point, value, formatTime, onRemove, rainTheme = 'dark' }: MapProbeProps) {
  const { t, lang } = useTranslation();
  // La unitat de l'app (°C o °F), com la desa usePreferences; només es llegeix (el radar no la pot canviar).
  const [unit] = useState<WeatherUnit>(() => (readStorage('meteoai_unit') === 'F' ? 'F' : 'C'));
  const [element] = useState(() => document.createElement('div'));
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const onRemoveRef = useRef(onRemove);
  useEffect(() => { onRemoveRef.current = onRemove; }, [onRemove]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const marker = new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([point.lng, point.lat]).addTo(map);
    markerRef.current = marker;
    // Escoltadors natius: Mapbox escolta al seu contenidor, que és dins l'arrel de React; un stopPropagation de React
    // hi arribaria tard. Per això el toc que treu l'etiqueta també es fa aquí (un clic o Enter al botó).
    const onEvent = (e: Event) => {
      e.stopPropagation();
      if (e.type === 'click' && (e.target as Element | null)?.closest?.('[data-testid="map-probe"]')) onRemoveRef.current();
    };
    STOPPED.forEach((type) => element.addEventListener(type, onEvent));
    return () => {
      STOPPED.forEach((type) => element.removeEventListener(type, onEvent));
      marker.remove();
      markerRef.current = null;
    };
    // El punt es mou amb setLngLat (efecte de sota): no cal refer el marcador.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element, mapRef, webglKey]);

  useEffect(() => {
    markerRef.current?.setLngLat([point.lng, point.lat]);
  }, [point.lng, point.lat]);

  const main = value ? probeMainText(value, unit, lang, t('timeBarDry', 'Sec')) : null;
  const time = !value ? '' : value.kind === 'rain' ? rainPeriodText(value.validSec, value.hours, formatTime) : formatTime(value.validSec);
  const sub = value ? probeSubText(value, time, lang, t('probeGust', 'Ratxa')) : null;
  const swatch = !value ? null
    : value.kind === 'rain' ? rainForecastColor(value.mmPerHour, rainTheme) ?? DRY_COLOR
      : rgb(value.kind === 'temperature' ? surfaceTempRgb(value.celsius, value.level) : windRgb(value.kmh));
  const text = value === null ? t('probeNoData', 'Sense dades')
    : value === undefined ? t('probeLoading', 'Carregant…')
      : `${main} · ${sub}`;

  return (
    <>
      {createPortal(
        <div className="relative w-0 h-0">
          <span
            aria-hidden="true"
            className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none rounded-full bg-white border-[3px] border-slate-950 shadow-[0_1px_6px_rgba(0,0,0,0.7)]"
          />
          {/* L'etiqueta surt de seguida, també mentre es llegeix: es veu que el toc ha anat bé. */}
          <button
              type="button"
              data-testid="map-probe"
              aria-busy={value === undefined}
              aria-label={`${text}. ${t('probeRemove', 'Treu el valor')}`}
              title={t('probeRemove', 'Treu el valor')}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 whitespace-nowrap pl-1.5 pr-2.5 py-1.5 rounded-xl bg-slate-950/90 border border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.6)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/90"
            >
              {value && swatch ? (
                <>
                  <span aria-hidden="true" className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center ring-1 ring-white/30" style={{ background: swatch }}>
                    {value.kind === 'wind' && value.fromDeg !== null && (
                      // La fletxa va cap on bufa (d'on ve + 180°), com les partícules.
                      <ArrowUp className="w-4 h-4 text-slate-950" strokeWidth={3} style={{ transform: `rotate(${value.fromDeg + 180}deg)` }} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[17px] font-black leading-none text-white">{main}</span>
                    <span className="block mt-0.5 text-[11px] leading-tight font-mono text-slate-300">{sub}</span>
                  </span>
                </>
              ) : (
                <span className="text-xs font-semibold text-slate-300">{text}</span>
              )}
          </button>
        </div>,
        element
      )}
      {/* Per al lector de pantalla: el valor en sortir o canviar (el punt no es pot posar amb el teclat). */}
      <span role="status" className="sr-only">{text}</span>
    </>
  );
}
