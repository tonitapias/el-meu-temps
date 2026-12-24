// src/components/tabs/dashboardTabs.ts
// Les pestanyes del tauler i què hi va de la graella de ginys.
import type { DetailWidgetId } from '../detailWidgetIds';

export type DashboardTab = 'now' | 'forecast' | 'detail' | 'sky';

/** En l'ordre de la barra. */
export const DASHBOARD_TABS: readonly DashboardTab[] = ['now', 'forecast', 'detail', 'sky'];

/**
 * Detall: les condicions d'ara, per importància. És l'ordre dins de cada grup (vegeu DetailSections): la temperatura,
 * sempre la primera; després, les que destaquen ara, en targetes, i la resta, en una llista. La cota de neu, quan surt,
 * l'última.
 */
export const DETAIL_TAB_WIDGETS: readonly DetailWidgetId[] = [
  'temperature', 'wind', 'uv', 'visibility', 'aqi', 'cloudLayers', 'pressure', 'dewPoint', 'cape', 'snowLevel'
];

export const tabElementId = (tab: DashboardTab): string => `dashboard-tab-${tab}`;
export const panelElementId = (tab: DashboardTab): string => `dashboard-panel-${tab}`;
