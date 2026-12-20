// src/components/tabs/TabBar.tsx
// La barra de pestanyes del tauler.
// - 'bottom' (mòbil i tauleta): fixa a baix, on arriba el polze. Es pinta a <body> (portal): així cap context
//   d'apilament del tauler (el peu és z-20) no la tapa, i els modals (z-50/z-100) sí que la cobreixen.
// - 'top' (escriptori, a partir de 1024 px): sota la capçalera i enganxada a dalt en fer scroll; a baix, en una
//   pantalla ampla, quedaria lluny i estranya.
// Patró de pestanyes d'ARIA: fletxes, Inici i Fi mouen el focus i activen la pestanya. El Radar i el Vent no són
// pestanyes (no tenen panell: obren el modal del mapa), per això van fora del tablist, al final.
//
// Com es veu (04/12/2026, «Consola + finestra del radar»): abans les pestanyes eren icona i nom en gris, sense vora
// ni fons, i passaven per etiquetes; el Radar pesava el mateix que una pestanya. Ara:
// - Les quatre pestanyes van dins d'un mateix marc (es llegeixen com un control) i la triada s'encén: vora i fons
//   cian, una mica de llum i una ratlla lluminosa a dalt. Sense animacions.
// - El Radar és de la família dels botons que obren un detall gran (DetailButton: «Compara els models», «Hora a
//   hora»): el to índigo, una miniatura d'un mapa amb pluja, núvols, un llamp i el punt del lloc, i a l'escriptori
//   la línia «Pluja, llamps, satèl·lit i més capes» i la fletxa. Al mòbil no hi cap la línia (la llegeix el lector
//   de pantalla): la insígnia de capes, la mateixa icona del botó de capes del mapa, diu que a dins n'hi ha més.
// - El fons de la barra és opac: amb el 95 % d'abans, el text del tauler que passava per sota es transparentava dins
//   del marc de les pestanyes.
//
// Vent (20/12/2026): abans era una pestanya dins del modal del radar; ara té el seu botó, germà del Radar i en verd (el
// color del vent al modal): índigo, el que passa ara; verd, la previsió. Mateixa alçada de barra. Al mòbil els dos botons
// fan 52-64 px i les pestanyes s'estrenyen (53 px a 360, 55 a 375). Per sota de 360 px no hi cap: el botó Vent no surt,
// el Radar torna a fer 64 px i el modal hi porta les pestanyes Radar i Vent de sempre (RadarModal, canSwitch).
//
// Pantalletes (20/12/2026): les pestanyes eren icona i nom sobre el marc, i els mapes, botons amb imatge; de costat es
// llegien com dues coses diferents. Ara la icona de cada pestanya va dins d'una pantalla petita amb la quadrícula de les
// miniatures dels mapes: les seccions en gris, els mapes en color, i la triada s'encén. A baix, la pantalla fa la mida de
// les miniatures i el nom té la seva alçada de línia (12 px): els noms de les pestanyes i els de Radar i Vent queden a la
// mateixa línia (abans, 4 px més amunt). A dalt, la pantalla va al costat del nom, com la miniatura dels mapes.
import { useId, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronRight, CloudSun, Layers, LayoutGrid, SunMoon, type LucideIcon } from 'lucide-react';
import type { TranslationType } from '../../translations';
import { DASHBOARD_TABS, panelElementId, tabElementId, type DashboardTab } from './dashboardTabs';
import { MAP_GRID, MAP_THUMB_BG, RadarMapThumb, WindMapThumb } from '../radar/MapThumbs';

const TAB_ICONS: Record<DashboardTab, LucideIcon> = {
  now: CloudSun,
  forecast: CalendarDays,
  detail: LayoutGrid,
  sky: SunMoon,
};

interface TabBarProps {
  active: DashboardTab;
  /** Pestanyes que ja tenen el panell muntat: només aquestes porten aria-controls (cap id penjat). */
  mounted: ReadonlySet<DashboardTab>;
  onSelect: (tab: DashboardTab) => void;
  onRadar: () => void;
  /** Obre el mapa de vent (el mateix modal que el radar, en mode vent). */
  onWind: () => void;
  strings: TranslationType['tabs'];
  /** On va la barra: fixa a baix (mòbil i tauleta, per defecte) o enganxada a dalt (escriptori). */
  placement?: 'bottom' | 'top';
  /** Amb un modal obert: ni clics ni teclat (el modal la tapa; amb el Tab s'hi podria arribar igualment). */
  inert?: boolean;
  /** S'amaga del tot (mentre s'escriu al cercador, que el teclat del mòbil la faria pujar damunt dels resultats). */
  concealed?: boolean;
}

// Comú a les dues posicions.
const PANEL = 'flex rounded-[18px] border border-white/[0.09] bg-white/[0.025]';
const TAB = 'relative flex items-center justify-center border font-semibold leading-none transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400/60';
const TAB_ON = 'border-sky-400/45 bg-sky-500/[0.14] text-sky-100 shadow-[inset_0_1px_0_rgba(125,211,252,0.18),0_0_16px_rgba(56,189,248,0.16)]';
const TAB_OFF = 'border-transparent text-slate-300 hover:bg-white/5 hover:text-slate-100';
const LED = 'absolute -top-px left-1/2 -ml-[9px] h-0.5 w-[18px] rounded-full';
const RADAR = 'border border-indigo-500/45 bg-indigo-500/[0.14] transition-colors hover:bg-indigo-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70';
const WIND = 'border border-emerald-500/45 bg-emerald-500/[0.14] transition-colors hover:bg-emerald-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70';
// La quadrícula de la targeta principal, en petit, com a fons del mapa de la miniatura.
const THUMB = MAP_THUMB_BG;
// La pantalleta de la icona de cada pestanya: la mateixa quadrícula; apagada, gris; la triada, encesa en cian.
const SCREEN = `flex shrink-0 items-center justify-center ${MAP_GRID}`;
const SCREEN_ON = 'bg-[#0b2236] shadow-[inset_0_0_0_1px_rgba(56,189,248,0.55),0_0_10px_rgba(56,189,248,0.22)]';
const SCREEN_OFF = 'bg-[#0a1222] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]';

// Les classes de cada lloc: a baix, icona damunt del nom; a dalt, icona i nom en línia.
// Per sota de 360 px, cinc botons: tot s'estreny (Radar de 64 px, marc i marges mínims, lletra d'11,5 px) perquè
// l'etiqueta més llarga («Previsión» i «Prévision», 51 px) hi càpiga sencera: a 320 px cada pestanya fa 57 px.
// De 360 a 374, sis botons: Radar i Vent de 52 px i pestanyes de 53 px, encara amb lletra d'11,5 px. A partir de 375,
// lletra de 12 px (pestanyes de 55 px), i els botons dels mapes creixen amb la pantalla (64 px a 412, 84 a 640).
// Les pestanyes no tenen farciment lateral: amb 2 px a cada costat, «Prévisions» es tallava i «Previsión» hi cabia just.
// La lletra de 12 px va amb text-[12px] i no text-xs: text-xs hi posaria una línia de 16 px i el nom quedaria més amunt
// que el dels botons dels mapes.
// Les pantalletes de les pestanyes i les miniatures dels mapes fan la mateixa mida: tot queda a la mateixa alçada.
const THUMB_SIZE_BOTTOM = 'h-6 w-[38px] rounded-md min-[360px]:h-7 min-[360px]:w-11 min-[360px]:rounded-[7px] sm:h-[29px] sm:w-[46px]';
const MAP_KEY_BOTTOM = 'relative shrink-0 min-[360px]:w-[52px] min-[375px]:w-14 min-[412px]:w-16 sm:w-[84px] flex-col items-center justify-center gap-[5px] rounded-2xl min-[360px]:rounded-[18px] text-xs font-semibold leading-none';
const PLACEMENT = {
  bottom: {
    bar: 'fixed inset-x-0 bottom-0 z-40 font-sans border-t border-white/10 bg-[#05060A] shadow-[0_-8px_24px_rgba(0,0,0,0.5)] pb-[env(safe-area-inset-bottom)]',
    row: 'max-w-5xl mx-auto flex items-stretch gap-1 min-[360px]:gap-1.5 px-2 py-[7px]',
    list: `${PANEL} flex-1 min-w-0 p-0.5 min-[360px]:p-1 min-[360px]:gap-0.5`,
    tab: `${TAB} flex-1 min-w-0 min-h-[50px] flex-col gap-[5px] rounded-[14px] text-[11.5px] min-[375px]:text-[12px]`,
    screen: THUMB_SIZE_BOTTOM,
    icon: 'h-4 w-4 sm:h-[18px] sm:w-[18px]',
    maps: 'contents',
    radar: `${RADAR} ${MAP_KEY_BOTTOM} w-16 flex text-indigo-100`,
    // Per sota de 360 px no hi cap: el vent hi és dins del modal del radar, com a pestanya.
    wind: `${WIND} ${MAP_KEY_BOTTOM} hidden min-[360px]:flex text-emerald-100`,
    thumb: `${THUMB} ${THUMB_SIZE_BOTTOM}`,
  },
  top: {
    bar: 'sticky top-0 z-30 -mx-4 md:-mx-6 mb-6 px-4 md:px-6 font-sans border-b border-white/10 bg-[#05060A] shadow-[0_8px_24px_rgba(0,0,0,0.45)]',
    row: 'flex items-center gap-4 py-2.5',
    list: `${PANEL} gap-0.5 p-1`,
    // Amb la pantalleta, els mateixos marges que els botons dels mapes (8 i 14 px): la pestanya fa l'amplada d'abans, i a
    // 1024 px la línia del Radar encara hi cap en una fila.
    tab: `${TAB} min-h-[42px] gap-2 pl-2 pr-3.5 rounded-[13px] text-sm`,
    screen: 'h-[22px] w-[34px] rounded-[6px]',
    icon: 'h-4 w-4',
    // Radar i Vent junts a la dreta. A 1024 px no hi caben sencers: el Radar s'estreny (a ~305 px en castellà i francès,
    // amb la línia encara en una fila; si no hi cabés, en faria dues) i el Vent no. Les fletxes, a partir de 1280 px.
    maps: 'ml-auto flex min-w-0 gap-2',
    radar: `${RADAR} min-w-0 w-[340px] min-h-[56px] flex items-center gap-3 py-[7px] pl-2 pr-3.5 rounded-2xl text-left`,
    wind: `${WIND} shrink-0 min-h-[56px] flex items-center gap-3 py-[7px] pl-2 pr-3.5 rounded-2xl text-left`,
    thumb: `${THUMB} h-[38px] w-[60px] rounded-[9px]`,
  },
} as const;

export default function TabBar({ active, mounted, onSelect, onRadar, onWind, strings, placement = 'bottom', inert = false, concealed = false }: TabBarProps) {
  const css = PLACEMENT[placement];
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const radarSubId = useId();
  const windSubId = useId();
  const top = placement === 'top';

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = DASHBOARD_TABS.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = index === last ? 0 : index + 1; break;
      case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    onSelect(DASHBOARD_TABS[next]);
    tabRefs.current[next]?.focus();
  };

  if (typeof document === 'undefined') return null;

  const bar = (
    <div className={concealed ? `${css.bar} hidden` : css.bar} inert={inert}>
      <div className={css.row}>
        <div role="tablist" aria-label={strings.label} className={css.list}>
          {DASHBOARD_TABS.map((tab, index) => {
            const selected = tab === active;
            const Icon = TAB_ICONS[tab];
            return (
              <button
                key={tab}
                ref={(el) => { tabRefs.current[index] = el; }}
                type="button"
                role="tab"
                id={tabElementId(tab)}
                aria-selected={selected}
                aria-controls={mounted.has(tab) ? panelElementId(tab) : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelect(tab)}
                onKeyDown={(event) => handleKeyDown(event, index)}
                className={`${css.tab} ${selected ? TAB_ON : TAB_OFF}`}
              >
                <span aria-hidden="true" className={`${LED} ${selected ? 'bg-sky-400 shadow-[0_0_8px_#38bdf8]' : 'bg-transparent'}`} />
                <span aria-hidden="true" className={`${SCREEN} ${css.screen} ${selected ? SCREEN_ON : SCREEN_OFF}`}>
                  <Icon className={`${css.icon} ${selected ? 'text-sky-300' : 'text-slate-400'}`} />
                </span>
                <span className="max-w-full truncate">{strings[tab]}</span>
              </button>
            );
          })}
        </div>

        <div className={css.maps}>
          <button
            type="button"
            onClick={onRadar}
            aria-label={strings.radarAria}
            aria-describedby={radarSubId}
            className={css.radar}
          >
            <span aria-hidden="true" className={css.thumb}><RadarMapThumb /></span>
            {top ? (
              <>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[15px] font-semibold leading-tight text-indigo-50">{strings.radar}</span>
                  <span id={radarSubId} className="text-xs leading-snug text-indigo-300">{strings.radarSub}</span>
                </span>
                <ChevronRight aria-hidden="true" className="hidden xl:block h-[18px] w-[18px] shrink-0 text-indigo-300" />
              </>
            ) : (
              <>
                <span>{strings.radar}</span>
                <span id={radarSubId} className="sr-only">{strings.radarSub}</span>
                <span aria-hidden="true" className="absolute -top-1.5 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-indigo-400/75 bg-[#1e1b4b] text-indigo-200">
                  <Layers className="h-3 w-3" strokeWidth={2.2} />
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onWind}
            aria-label={strings.windAria}
            aria-describedby={windSubId}
            className={css.wind}
          >
            <span aria-hidden="true" className={css.thumb}><WindMapThumb /></span>
            {top ? (
              <>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-[15px] font-semibold leading-tight text-emerald-50">{strings.wind}</span>
                  <span id={windSubId} className="whitespace-nowrap text-xs leading-snug text-emerald-300">{strings.windSub}</span>
                </span>
                <ChevronRight aria-hidden="true" className="hidden xl:block h-[18px] w-[18px] shrink-0 text-emerald-300" />
              </>
            ) : (
              <>
                <span>{strings.wind}</span>
                <span id={windSubId} className="sr-only">{strings.windSub}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return placement === 'bottom' ? createPortal(bar, document.body) : bar;
}
