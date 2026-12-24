// src/components/DetailWidgetsGrid.tsx
// La graella dels ginys de detall (temperatura, vent, UV, visibilitat... i cota de neu), cadascun a la seva targeta, que
// n'obre el modal. El sol i la lluna ja no hi són: la pestanya Cel té els seus plafons (components/sky). Abans vivia dins ExpertWidgets; ara és una peça a part i `ids` tria quins ginys hi surten i en quin
// ordre, perquè es puguin repartir en llocs diferents. Els valors es calculen exactament igual que abans.
import React, { useMemo } from 'react';
import { Gauge } from 'lucide-react';
import { ExtendedWeatherData } from '../types/weatherLogicTypes';

import { Language, TRANSLATIONS } from '../translations';
import { WeatherUnit } from '../utils/formatters';

import { UVIndexWidget } from './widgets/UVIndexWidget';
import type { ChartDataPoint } from './ForecastSection';
import { ALL_DETAIL_WIDGETS, type DetailWidgetId } from './detailWidgetIds';
import { buildTemperatureWindow } from '../utils/temperatureDetail';
import { buildDetailCardLabel } from '../utils/detailCardLabel';
import { detailCardInput } from '../utils/detailCardInput';
import { buildDetailReadings } from '../utils/detailReadings';
import type { DetailRowId } from '../utils/detailRow';
import {
  CompassGauge,
  SnowLevelWidget,
  CloudLayersWidget,
  CircularGauge,
  DewPointWidget,
  CapeWidget,
  AqiWidget,
  VisibilityWidget,
  TemperatureWidget
} from './widgets';

const NO_FULL_ROW: readonly DetailWidgetId[] = [];
const NO_PLACEMENT: Partial<Record<DetailWidgetId, string>> = {};
const DEFAULT_GRID_CLASS = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 pb-20 grid-flow-dense';

// onIntent: el dit toca o el focus arriba a la targeta, abans del clic; serveix per precarregar el modal.
// fullRow: ocupa tota la fila a qualsevol amplada. És per als ginys panoràmics: la temperatura (la primera) i la cota de
// neu, que només surt de vegades i sempre queda l'última: sense això a PC es quedava sola en 1 de 4 columnes (i en 1 de 2
// a tauleta).
// `col-span-full` (de la primera a l'última columna) val per a qualsevol graella, també la de 3 de les pestanyes.
// placement: el lloc de la targeta al PC (utils/detailLayout.ts); a partir de 1280 px mana sobre cols i fullRow.
// label: nom accessible del botó ("Vent 6 km/h SO · Detall", utils/detailCardLabel.ts). Sense nom, el lector de pantalla
// llegia tot el contingut de la targeta barrejat ("VENT 239° SO N S O E VENT FLUIXET 6 KM/H…").
interface WidgetCardProps { children: React.ReactNode; label: string; cols?: number; fullRow?: boolean; placement?: string; onClick?: () => void; onIntent?: () => void; }

const WidgetCard = ({ children, label, cols = 1, fullRow = false, placement = '', onClick, onIntent }: WidgetCardProps) => (
  <div
    className={`${fullRow ? 'col-span-full' : `col-span-1 ${cols === 2 ? 'md:col-span-2' : ''}`} ${placement} h-full flex flex-col duration-700 rounded-2xl overflow-hidden bg-white/5 border border-white/10 shadow-lg ${onClick ? 'cursor-pointer transition-colors hover:border-white/20 hover:bg-white/[0.07] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60' : ''}`}
    onClick={onClick}
    onPointerDown={onIntent}
    onFocus={onIntent}
    role={onClick ? 'button' : undefined}
    aria-label={onClick ? label : undefined}
    tabIndex={onClick ? 0 : undefined}
    onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
  >
    {children}
  </div>
);

export interface DetailWidgetsGridProps {
  weatherData: ExtendedWeatherData;
  aqiData: Record<string, unknown> | null;
  /** La qualitat de l'aire encara pot arribar: el giny diu «carregant», no «N/D». */
  aqiPending?: boolean;
  lang: Language;
  unit: WeatherUnit;
  freezingLevel: number | null;
  /** Inversió ara (calculations.currentSnowInversion): a terra glaça i la isoterma és amunt, no es dona cota. */
  snowInversion?: boolean;
  // calculations.chartDataFull (comença a l'hora actual): l'evolució de 48 h del giny de cota de neu,
  // la mateixa sèrie que llegeix SnowLevelModal.
  chartDataFull?: ChartDataPoint[];
  onShowStormModal: () => void;
  onShowAqiModal: () => void;
  onShowUvModal: () => void;
  onShowPressureModal: () => void;
  onShowComfortModal: () => void;
  onShowVisibilityModal: () => void;
  onShowCloudLayersModal: () => void;
  onShowSnowLevelModal: () => void;
  onShowWindModal: () => void;
  onShowTemperatureModal: () => void;
  // Codi de temps de la capçalera (ja passat per la política de boira): decideix si el giny de
  // Visibilitat pot dir "boira" (vegeu utils/visibilityDisplay.ts).
  effectiveCode?: number | null;
  /** Quins ginys i en quin ordre. Per defecte, tots en l'ordre de sempre. */
  ids?: readonly DetailWidgetId[];
  /** Classe de la graella. Per defecte, la de 4 columnes de sempre. */
  className?: string;
  /** Els que ocupen tota la fila, a més de la temperatura i la cota de neu (la pestanya Detall els tria: DetailSections). */
  fullRowIds?: readonly DetailWidgetId[];
  /** El lloc de cada targeta al PC, si la graella hi canvia (DetailSections). */
  placement?: Partial<Record<DetailWidgetId, string>>;
}

export default function DetailWidgetsGrid({ weatherData, aqiData, aqiPending = false, lang, unit, freezingLevel, snowInversion = false, chartDataFull, onShowStormModal, onShowAqiModal, onShowUvModal, onShowPressureModal, onShowComfortModal, onShowVisibilityModal, onShowCloudLayersModal, onShowSnowLevelModal, onShowWindModal, onShowTemperatureModal, effectiveCode = null, ids = ALL_DETAIL_WIDGETS, className = DEFAULT_GRID_CLASS, fullRowIds = NO_FULL_ROW, placement = NO_PLACEMENT }: DetailWidgetsGridProps) {
  const { current } = weatherData;
  // Els valors d'ara, en un sol lloc: els mateixos que llegeixen la llista compacta i la regla de què destaca.
  const r = useMemo(
    () => buildDetailReadings({ weatherData, aqiData, effectiveCode, freezingLevel, snowInversion }),
    [weatherData, aqiData, effectiveCode, freezingLevel, snowInversion]
  );
  // Títols del vent i la pressió del diccionari de l'idioma (abans "Wind" i "Pressure" en anglès per a es i fr).
  const trLabels = TRANSLATIONS[lang] ?? TRANSLATIONS.ca;

  // La temperatura d'ara del giny (i de la capçalera): la primera hora de la seva finestra (només si la targeta hi és).
  const temperatureNow = useMemo(
    () => (ids.includes('temperature') ? buildTemperatureWindow(weatherData, 1)[0]?.temp ?? null : null),
    [ids, weatherData]
  );

  if (!current) return null;

  const cardLabel = (id: DetailRowId) => buildDetailCardLabel(detailCardInput(id, r, unit), lang);
  const place = (id: DetailWidgetId) => ({ fullRow: fullRowIds.includes(id), placement: placement[id] });

  const renderWidget = (id: DetailWidgetId): React.ReactNode => {
    switch (id) {
      case 'temperature':
        // Panoràmic a tota l'amplada (com la cota de neu): ara, sensació, rang d'avui i les pròximes 24 h.
        return (
          <WidgetCard key={id} fullRow onClick={onShowTemperatureModal} label={buildDetailCardLabel({ id, celsius: temperatureNow, unit }, lang)}>
              <TemperatureWidget weatherData={weatherData} unit={unit} lang={lang} />
          </WidgetCard>
        );
      case 'wind':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowWindModal} label={cardLabel(id)}>
              <CompassGauge
                degrees={r.windDegrees}
                speed={r.windKmh}
                gusts={r.gustKmh}
                label={trLabels.wind}
                lang={lang}
              />
          </WidgetCard>
        );
      case 'uv':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowUvModal} label={cardLabel(id)}>
              <UVIndexWidget uvIndex={r.uvIndex} lang={lang} />
          </WidgetCard>
        );
      case 'visibility':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowVisibilityModal} label={cardLabel(id)}>
              <VisibilityWidget visibility={r.visibility.meters} bound={r.visibility.bound} lang={lang} />
          </WidgetCard>
        );
      case 'cloudLayers':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowCloudLayersModal} label={cardLabel(id)}>
              <CloudLayersWidget low={r.cloudLow} mid={r.cloudMid} high={r.cloudHigh} lang={lang} />
          </WidgetCard>
        );
      case 'pressure':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowPressureModal} label={cardLabel(id)}>
              <CircularGauge
                  // Gauge, la mateixa icona que el modal de Pressió (abans AlertOctagon, que semblava un avís).
                  icon={<Gauge className="w-5 h-5 text-indigo-400"/>}
                  label={trLabels.pressure}
                  value={r.pressureHpa}
                  max={1050}
                  subText="hPa"
                  color="text-indigo-400"
                  trendValue={r.pressureDelta}
                  lang={lang}
              />
          </WidgetCard>
        );
      case 'dewPoint':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowComfortModal} label={cardLabel(id)}>
              {/* Risc Zero Aplicat: Evitem el "?? 0" en l'humitat i confiem en el tipatge natiu undefined */}
              <DewPointWidget
                  value={r.dewPoint}
                  humidity={r.humidity}
                  lang={lang}
              />
          </WidgetCard>
        );
      case 'cape':
        return (
          <WidgetCard key={id} {...place(id)} onClick={onShowStormModal} label={cardLabel(id)}>
              <CapeWidget capeData={r.capeSeries} currentHourIndex={r.hourIndex} lang={lang} />
          </WidgetCard>
        );
      case 'aqi':
        return (
          <WidgetCard key={id} cols={2} {...place(id)} onClick={onShowAqiModal} label={cardLabel(id)}>
              <AqiWidget data={r.aqiCurrent} lang={lang} pending={aqiPending} />
          </WidgetCard>
        );
      case 'snowLevel':
        if (!r.showSnowLevel || freezingLevel === null) return null;
        return (
          <WidgetCard key={id} fullRow placement={placement[id]} onClick={onShowSnowLevelModal} label={cardLabel(id)}>
              <SnowLevelWidget
                  freezingLevel={freezingLevel}
                  snowInversion={snowInversion}
                  chartData={chartDataFull}
                  elevation={r.elevation}
                  unit={unit}
                  lang={lang}
              />
          </WidgetCard>
        );
      default:
        return null;
    }
  };

  return (
    <div className={className}>
      {ids.map(renderWidget)}
    </div>
  );
}
