// src/components/DetailSections.tsx
// La pestanya Detall en dos grups: la temperatura, sempre la primera i gran; «Destaca ara», amb les targetes senceres de
// les lectures que surten del normal (utils/detailHighlights.ts); i «La resta», en una llista compacta que obre els
// mateixos modals. Abans eren sempre deu targetes de la mateixa mida (tres pantalles i mitja de mòbil), hi passés o no
// alguna cosa.
// Al mòbil i a tauleta, l'un sota l'altre. A partir de 1280 px, la llista va al costat de les targetes mentre aquestes
// facin una sola fila; si en fan més, a sota i en dues columnes (utils/detailLayout.ts), perquè no hi quedi cap buit.
import { useId, useMemo } from 'react';
import DetailWidgetsGrid, { type DetailWidgetsGridProps } from './DetailWidgetsGrid';
import { DetailReadingsList, type DetailListItem } from './DetailReadingsList';
import { DETAIL_TAB_WIDGETS } from './tabs/dashboardTabs';
import type { DetailWidgetId } from './detailWidgetIds';
import { TRANSLATIONS, type Language } from '../translations';
import { buildDetailReadings } from '../utils/detailReadings';
import { splitDetailWidgets } from '../utils/detailHighlights';
import { layoutDetailHighlights } from '../utils/detailLayout';
import { buildDetailCardLabel } from '../utils/detailCardLabel';
import { buildDetailRow, type DetailRowId } from '../utils/detailRow';
import { detailCardInput } from '../utils/detailCardInput';
import { buildSnowLevelWindow } from '../utils/snowLevelWindow';

type DetailSectionsProps = Omit<DetailWidgetsGridProps, 'ids' | 'className' | 'fullRowIds' | 'placement'>;

const GAP = 'gap-4 sm:gap-6';
const HIGHLIGHT_GRID = `grid grid-cols-1 sm:grid-cols-2 ${GAP} grid-flow-dense`;
const TEMPERATURE: readonly DetailWidgetId[] = ['temperature'];
const BESIDE = 'xl:grid xl:grid-cols-[minmax(0,10fr)_minmax(0,7fr)]';

export default function DetailSections(props: DetailSectionsProps) {
  const { weatherData, aqiData, aqiPending = false, unit, freezingLevel, snowInversion = false, chartDataFull, effectiveCode = null } = props;
  const lang: Language = props.lang in TRANSLATIONS ? props.lang : 'ca';
  const t = TRANSLATIONS[lang].detailTab;
  const titleId = useId();

  const readings = useMemo(
    () => buildDetailReadings({ weatherData, aqiData, effectiveCode, freezingLevel, snowInversion }),
    [weatherData, aqiData, effectiveCode, freezingLevel, snowInversion]
  );
  const { highlighted, rest } = useMemo(() => splitDetailWidgets(DETAIL_TAB_WIDGETS, readings), [readings]);
  const { listBeside, fullRow, placement } = useMemo(() => layoutDetailHighlights(highlighted), [highlighted]);
  const snowMin48h = useMemo(() => buildSnowLevelWindow(chartDataFull).min?.value ?? null, [chartDataFull]);

  if (!weatherData.current) return null;

  const open: Record<DetailRowId, () => void> = {
    wind: props.onShowWindModal,
    uv: props.onShowUvModal,
    visibility: props.onShowVisibilityModal,
    aqi: props.onShowAqiModal,
    cloudLayers: props.onShowCloudLayersModal,
    pressure: props.onShowPressureModal,
    dewPoint: props.onShowComfortModal,
    cape: props.onShowStormModal,
    snowLevel: props.onShowSnowLevelModal,
  };
  const items: DetailListItem[] = (rest as DetailRowId[]).map(id => ({
    id,
    label: t[id],
    ...buildDetailRow(id, readings, { lang, unit, aqiPending, snowMin48h }),
    ariaLabel: buildDetailCardLabel(detailCardInput(id, readings, unit), lang),
    onOpen: open[id],
  }));
  const calm = highlighted.length === 0;

  return (
    <div className={`flex flex-col ${GAP} ${listBeside ? BESIDE : ''}`}>
      <div className={`flex min-w-0 flex-col ${GAP}`}>
        <DetailWidgetsGrid {...props} ids={TEMPERATURE} className={`grid grid-cols-1 ${calm ? 'xl:flex-1' : ''}`} />
        {!calm && (
          <section aria-labelledby={titleId} className="flex flex-col gap-3">
            <h3 id={titleId} className="px-1 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-slate-200">{t.highlighted}</h3>
            <DetailWidgetsGrid {...props} ids={highlighted} fullRowIds={fullRow} placement={placement} className={`${HIGHLIGHT_GRID} ${listBeside ? '' : 'xl:grid-cols-12'}`} />
          </section>
        )}
      </div>
      <DetailReadingsList title={calm ? t.nothing : t.rest} items={items} columns={listBeside ? 1 : 2} />
    </div>
  );
}
