import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent
} from 'react';
import {
  Layers,
  X as CloseIcon,
  Moon,
  Camera,
  CloudRain,
  Type as TypeIcon,
  Flame,
  Mountain,
  Zap,
  Gauge,
  Check,
  ChevronDown
} from 'lucide-react';
import { useTranslation } from '../../i18n';
import {
  BaseLayerType,
  BaseLayerConfig,
  Overlays,
  CloudSource,
  type AirmassSource,
  HdAgency,
  OverlayToggleKey,
  isHdSource,
  tempLevelOf
} from '../../utils/radarPhysics';
import { countWeatherLayers, countWindLayers } from '../../utils/radarLayerPrefs';
import { HISTORY_HIDDEN_LAYERS, satelliteHistoryOverlays } from '../../utils/satelliteHistory';
import { RAIN_FORECAST_HIDDEN_LAYERS, rainForecastOverlays } from '../../utils/rainForecast';
import { FORECAST_HIDDEN_LAYERS, temperatureForecastOverlays } from '../../utils/temperatureForecast';
import type { MapSpan } from './MapSpanToggle';
import { windViewOverlays } from '../../utils/windField';

// Menú de capes del radar, en dues pestanyes que responen dues preguntes:
// - Meteo: quin temps vull veure. A dalt, les capes que se sumen damunt del
//   mapa (pluja, llamps, isobares), com a rajoles que s'encenen i s'apaguen.
//   A sota, la imatge de fons, que és una sola alhora: cap, núvols (en
//   infraroig o en color) o temperatura. El que és per a qui en sap més (les
//   masses d'aire, la temperatura a 850 i 500 hPa i les isohipses) és a «En
//   altura», una fila plegada que s'obre sola si hi ha res encès. Les imatges
//   que hi ha són de la mateixa tria: en agafar-ne una, la de dalt es treu.
// - Mapa: com vull el mapa. L'estil del mapa (un sol) i els detalls (nit,
//   noms, relleu 3D, foto NASA, focs).
// La gramàtica és la mateixa a tot arreu: una imatge vol dir «en tries una»;
// una icona amb un cercle de marca vol dir «se suma». A mòbil és un full que
// puja des de baix; a partir de `sm`, un panell al costat del botó. Sense
// desenfocaments ni filtres: va damunt d'un mapa WebGL animat i ha d'anar
// fluid en mòbils modestos.
//
// Amb el mapa de vent obert (`view === 'wind'`), la pluja, els llamps, la
// imatge de fons i la foto NASA no es dibuixen: el menú les mostra com a
// «només al radar», però es poden canviar igualment (s'aplicaran al radar).

export type RadarMenuView = 'radar' | 'wind';

interface RadarLayerMenuProps {
  showLayerMenu: boolean;
  setShowLayerMenu: (show: boolean) => void;
  activeBaseLayer: BaseLayerType;
  setActiveBaseLayer: (layer: BaseLayerType) => void;
  overlays: Overlays;
  toggleOverlay: (key: OverlayToggleKey) => void;
  cloudSource: CloudSource;
  setCloudSource: (source: CloudSource) => void;
  // Satèl·lit HD que veu millor on mira el mapa (hdAgencyForPoint del centre), el dels «Núvols» en color, i si hi arriba.
  hdAgency: HdAgency;
  hdCovered: boolean;
  // Font d'Airmass d'on mira el mapa (airmassSourceForPoint del centre).
  airmassSource: AirmassSource;
  // Satèl·lit d'on surten ara els «Núvols» (useCloudSatellite); null, l'IR global.
  cloudSatellite?: HdAgency | null;
  baseLayers: Record<BaseLayerType, BaseLayerConfig>;
  // Quin mapa es veu: el radar o el mapa de vent. Per defecte, el radar.
  view?: RadarMenuView;
  // Quines hores es miren al radar. Amb la temperatura a 6 dies, la pluja, els llamps, la nit i els focs no s'hi veuen; amb les
  // últimes 24 h del satèl·lit, la pluja i els llamps. Amb la pluja a 6 dies, cap satèl·lit.
  span?: MapSpan;
  // S'ha triat una imatge de fons, també si ja era la triada però no es veia (amb la pluja a 6 dies).
  onPickBackdrop?: (next: Backdrop) => void;
}

type Accent = 'cyan' | 'amber' | 'indigo' | 'orange' | 'emerald' | 'white';
type Tab = 'weather' | 'map';
// La imatge de fons, tal com la tria l'usuari. Les tres temperatures són les masses d'aire en superfície (cloudSource
// 'airmass' + overlays.airmassSurface), cadascuna al seu nivell (tempLevelOf). A sota, les que són a «En altura».
export type Backdrop = 'none' | 'clouds' | 'temperature' | AloftBackdrop;
type AloftBackdrop = 'airmass' | 'temp850' | 'temp500';
const ALOFT_BACKDROPS: readonly Backdrop[] = ['airmass', 'temp850', 'temp500'];
const TEMP_BACKDROPS = { surface: 'temperature', mid: 'temp850', upper: 'temp500' } as const;

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/90';

const TILE_ON: Record<Accent, string> = {
  cyan: 'bg-cyan-500/[0.14] border-cyan-400/60',
  amber: 'bg-amber-500/[0.14] border-amber-400/60',
  indigo: 'bg-indigo-500/[0.18] border-indigo-400/60',
  orange: 'bg-orange-500/[0.14] border-orange-400/60',
  emerald: 'bg-emerald-500/[0.14] border-emerald-400/60',
  white: 'bg-white/[0.10] border-white/45'
};
const TILE_IDLE = 'bg-white/[0.035] border-white/10 hover:bg-white/[0.07] hover:border-white/20';
const ICON_ON: Record<Accent, string> = {
  cyan: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300',
  amber: 'bg-amber-500/15 border-amber-400/40 text-amber-300',
  indigo: 'bg-indigo-500/20 border-indigo-400/40 text-indigo-300',
  orange: 'bg-orange-500/15 border-orange-400/40 text-orange-300',
  emerald: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300',
  white: 'bg-white/10 border-white/30 text-white'
};
const ICON_IDLE = 'bg-white/[0.05] border-white/10 text-slate-400';
const CHECK_ON: Record<Accent, string> = {
  cyan: 'bg-cyan-400',
  amber: 'bg-amber-400',
  indigo: 'bg-indigo-400',
  orange: 'bg-orange-400',
  emerald: 'bg-emerald-400',
  white: 'bg-slate-100'
};

// Miniatures dibuixades amb CSS (sense baixar res): l'estil de cada mapa de
// fons i un tast de cada imatge de fons del temps.
const PICTURES: Record<BaseLayerType | Backdrop, CSSProperties> = {
  dark: { background: 'linear-gradient(135deg,#283041,#131823)' },
  light: { background: 'linear-gradient(135deg,#f1f3f5,#d3d8de)' },
  relief: { background: 'linear-gradient(135deg,#ddd2a8 0%,#b3bf8d 52%,#93b6cb 53%,#abc9da 100%)' },
  sat_optic: { background: 'linear-gradient(135deg,#3d5c40 0%,#29402d 52%,#1c3b55 53%,#142f48 100%)' },
  black_marble: { background: '#0b1026' },
  none: { background: 'repeating-linear-gradient(135deg,rgba(255,255,255,0.07) 0 6px,transparent 6px 12px),#0b1220' },
  clouds: {
    background:
      'radial-gradient(circle at 25% 35%,rgba(255,255,255,0.7),transparent 42%),radial-gradient(circle at 72% 62%,rgba(255,255,255,0.5),transparent 46%),#1b2433'
  },
  airmass: { background: 'linear-gradient(120deg,#b0306a,#7a3fb0 35%,#2f7d4b 62%,#c29a3a 92%)' },
  temperature: { background: 'linear-gradient(90deg,#3b5bdb,#22b8cf 30%,#fcc419 58%,#f76707 82%,#c92a2a)' },
  temp850: { background: 'linear-gradient(90deg,#5f3dc4,#3b5bdb 25%,#22b8cf 50%,#94d82d 75%,#fcc419)' },
  temp500: { background: 'linear-gradient(90deg,#862e9c,#5f3dc4 35%,#3b5bdb 70%,#22b8cf)' }
};
const COAST_COLOR: Partial<Record<BaseLayerType, string>> = {
  dark: '#46536a',
  light: '#9aa3ad',
  relief: 'rgba(255,255,255,0.7)',
  sat_optic: 'rgba(255,255,255,0.55)'
};

// Miniatures de les pestanyes, com les de Radar i Vent de la capçalera, però del que tens triat: a Meteo, la imatge de
// fons amb el que hi ha a sobre (pluja, llamps, isobares), el mapa del temps en petit; a Mapa, l'estil del mapa amb la
// costa i, si hi ha els noms, un poble amb el seu nom. La de Meteo és també el botó de capes, en gran. Al mapa de vent, el
// fons és el vent (com la pestanya Vent de dalt): la pluja, els llamps i els núvols no s'hi veuen.
const THUMB_SMALL = 'relative w-9 h-9 shrink-0 rounded-lg overflow-hidden ring-1 ring-white/10';
function WeatherTabThumb({
  backdrop,
  rain,
  lightning,
  isobars,
  wind,
  className = THUMB_SMALL
}: {
  backdrop: Backdrop;
  /** La del radar o, amb els seus colors, la prevista. */
  rain: boolean | 'forecast';
  lightning: boolean;
  isobars: boolean;
  wind?: boolean;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={className} style={wind ? undefined : PICTURES[backdrop]}>
      <svg viewBox="0 0 36 36" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 w-full h-full">
        {wind && (
          <g transform="scale(0.9)">
            <rect width="40" height="40" fill="#1d4fbf" />
            <path d="M0 14 C12 10 24 22 40 15 L40 40 L0 40 Z" fill="#0fb5c9" />
            <path d="M0 24 C12 20 24 31 40 25 L40 40 L0 40 Z" fill="#16b886" />
            <path d="M0 33 C12 29 24 38 40 33 L40 40 L0 40 Z" fill="#f2c12e" />
            <path d="M3 9 C12 5 22 13 37 7" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.85" />
            <path d="M3 19 C13 15 23 24 37 17" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.85" />
          </g>
        )}
        {isobars && (
          <>
            <path d="M-2 9 C9 3 22 15 38 8" stroke="rgba(15,23,42,0.6)" strokeWidth="2.6" fill="none" />
            <path d="M-2 9 C9 3 22 15 38 8" stroke="#fff" strokeWidth="1.1" fill="none" />
            <path d="M-2 25 C9 19 22 31 38 24" stroke="rgba(15,23,42,0.6)" strokeWidth="2.6" fill="none" />
            <path d="M-2 25 C9 19 22 31 38 24" stroke="#fff" strokeWidth="1.1" fill="none" />
          </>
        )}
        {rain && (
          <>
            <ellipse cx="13" cy="19" rx="10" ry="6.5" fill={rain === 'forecast' ? '#6f50ee' : '#0e7490'} />
            <ellipse cx="14" cy="20" rx="5.5" ry="3.6" fill={rain === 'forecast' ? '#c97af6' : '#16a34a'} />
            <ellipse cx="15" cy="20.5" rx="2.4" ry="1.6" fill={rain === 'forecast' ? '#ffb8c8' : '#facc15'} />
          </>
        )}
        {lightning && <path d="M27 5 L21.5 17 H25.5 L22.5 30 L31.5 14 H27.5 L30.5 5 Z" fill="#fbbf24" stroke="rgba(15,23,42,0.7)" strokeWidth="0.8" strokeLinejoin="round" />}
      </svg>
    </span>
  );
}

function MapTabThumb({ base, labels }: { base: BaseLayerType; labels: boolean }) {
  const light = base === 'light' || base === 'relief';
  return (
    <span aria-hidden="true" className="relative w-9 h-9 shrink-0 rounded-lg overflow-hidden ring-1 ring-white/10" style={PICTURES[base]}>
      <svg viewBox="0 0 36 36" className="absolute inset-0 w-full h-full">
        <path d="M0 27 C 6 24, 8 15, 14 17 S 22 26, 27 20 S 32 9, 36 12" fill="none" stroke={COAST_COLOR[base] ?? 'rgba(255,255,255,0.5)'} strokeWidth="1.4" />
        {labels && (
          <>
            <circle cx="11" cy="9" r="2" fill={light ? '#1e293b' : '#fff'} />
            <rect x="15" y="7.5" width="14" height="3" rx="1.5" fill={light ? '#1e293b' : '#fff'} opacity="0.85" />
          </>
        )}
      </svg>
    </span>
  );
}

const HD_NAMES: Record<HdAgency, string> = { meteosat: 'Meteosat', goes: 'GOES', himawari: 'Himawari' };

type IconType = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>;

// Fletxes, Inici i Fi dins d'un grup d'opcions (radiogroup o tablist), com
// els botons d'opció del sistema: la fletxa tria l'opció i hi porta el focus.
function moveWithArrows(e: ReactKeyboardEvent<HTMLElement>, index: number, count: number, select: (next: number) => void) {
  let next = -1;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % count;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + count) % count;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = count - 1;
  if (next < 0) return;
  e.preventDefault();
  select(next);
  const siblings = Array.from(e.currentTarget.parentElement?.children ?? []) as HTMLElement[];
  siblings.filter((el) => el.getAttribute('role') === e.currentTarget.getAttribute('role'))[next]?.focus();
}

function SectionTitle({ id, children, note }: { id: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-2 px-0.5 flex items-baseline justify-between gap-2">
      <h3 id={id} className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">{children}</h3>
      {note}
    </div>
  );
}

// Capa que se suma: rajola amb icona i cercle de marca (aria-pressed).
function LayerTile({
  id,
  icon: Icon,
  label,
  sub,
  desc,
  accent,
  on,
  unavailable = false,
  onClick
}: {
  id: string;
  icon: IconType;
  label: string;
  sub: string;
  desc: string;
  accent: Accent;
  on: boolean;
  // No es veu amb el que hi ha ara al mapa: apagada i sense poder-la tocar (l'elecció de l'usuari no canvia).
  unavailable?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={unavailable}
      aria-pressed={on}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-desc`}
      title={desc}
      onClick={onClick}
      className={`min-h-[88px] p-2.5 flex flex-col justify-between gap-2 rounded-2xl border text-left transition-colors ${FOCUS} ${on ? TILE_ON[accent] : unavailable ? 'bg-transparent border-dashed border-white/15 opacity-70 cursor-not-allowed' : TILE_IDLE}`}
    >
      <span aria-hidden="true" className="flex items-start justify-between">
        <span className={`w-8 h-8 rounded-full border flex items-center justify-center ${on ? ICON_ON[accent] : ICON_IDLE}`}>
          <Icon className="w-4 h-4" />
        </span>
        <span className={`w-[18px] h-[18px] rounded-full flex items-center justify-center ${on ? CHECK_ON[accent] : 'border-2 border-white/25'}`}>
          {on && <Check className="w-3 h-3 text-slate-950" strokeWidth={3.5} />}
        </span>
      </span>
      <span className="min-w-0">
        <span id={`${id}-name`} className="block text-sm font-bold leading-tight text-white">{label}</span>
        <span aria-hidden="true" className="block mt-0.5 text-xs leading-tight text-slate-400">{sub}</span>
      </span>
      <span id={`${id}-desc`} className="sr-only">{desc}</span>
    </button>
  );
}

// Opció que és una sola alhora: una imatge amb el nom (role="radio"). `sub`, una segona línia més petita (l'altitud);
// `prefix`, el que el nom no diu i al lector de pantalla li cal («Temperatura 850 hPa uns 1.500 m»).
function PictureOption({
  label,
  sub,
  prefix,
  picture,
  coast,
  selected,
  tabbable,
  tall,
  onSelect,
  onKeyDown
}: {
  label: string;
  sub?: string;
  prefix?: string;
  picture: CSSProperties;
  coast?: string;
  selected: boolean;
  // El que rep el focus amb Tab: l'opció triada (o la primera, si no n'hi ha cap).
  tabbable: boolean;
  tall?: boolean;
  onSelect: () => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={tabbable ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={`relative ${tall ? 'h-[72px]' : 'h-16'} rounded-2xl border-2 overflow-hidden text-left transition-colors ${FOCUS} ${
        selected ? 'border-cyan-400' : 'border-white/10 hover:border-white/30'
      }`}
    >
      <span aria-hidden="true" className="absolute inset-0" style={picture}>
        {coast && (
          <svg viewBox="0 0 90 40" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
            <path d="M0 30 C 14 26, 18 16, 30 18 S 46 30, 58 22 S 74 8, 90 14" fill="none" stroke={coast} strokeWidth="1.5" />
          </svg>
        )}
      </span>
      {selected && (
        <span aria-hidden="true" className="absolute right-1.5 top-1.5 w-5 h-5 rounded-full bg-cyan-400 flex items-center justify-center shadow-[0_1px_4px_rgba(0,0,0,0.5)]">
          <Check className="w-3 h-3 text-slate-950" strokeWidth={3.5} />
        </span>
      )}
      <span className="absolute left-1.5 bottom-1.5 max-w-[calc(100%-12px)] px-1.5 py-0.5 rounded-md bg-black/75 text-xs max-[359px]:text-[11px] font-bold leading-tight text-white">
        {prefix && <><span className="sr-only">{prefix}</span>{' '}</>}
        {label}
        {sub && <>{' '}<span className="block text-[11px] max-[359px]:text-[10px] font-medium text-slate-300">{sub}</span></>}
      </span>
    </button>
  );
}

// Dues opcions de text en una càpsula (role="radiogroup"). `sub`, una segona línia més petita que explica l'opció.
function Segmented<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
  accent = 'cyan'
}: {
  label: string;
  options: { value: T; label: string; sub?: string }[];
  value: T;
  onChange: (value: T) => void;
  accent?: 'cyan' | 'indigo';
}) {
  const onClass = accent === 'indigo' ? 'bg-indigo-500/25 border-indigo-400/60 text-indigo-50' : 'bg-cyan-500/20 border-cyan-400/60 text-cyan-50';
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-1 p-1 rounded-xl bg-black/40 border border-white/10" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((option, i) => {
        const selected = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => { if (!selected) onChange(option.value); }}
            onKeyDown={(e) => moveWithArrows(e, i, options.length, (next) => { if (options[next].value !== value) onChange(options[next].value); })}
            className={`min-h-[44px] px-2 rounded-lg border text-[13px] font-semibold leading-tight transition-colors ${FOCUS} ${
              selected ? onClass : 'border-transparent text-slate-300 hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            {option.label}
            {/* L'espai, fora de la línia de sota: el nom accessible és «Color com una foto». */}
            {option.sub && <>{' '}<span className="block text-[11px] font-medium opacity-75">{option.sub}</span></>}
          </button>
        );
      })}
    </div>
  );
}

// Les isohipses, a «En altura»: se sumen, com una rajola, però en una fila sota les tres imatges.
function IsohypsesRow({ id, label, sub, desc, on, onClick }: { id: string; label: string; sub: string; desc: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-desc`}
      title={desc}
      onClick={onClick}
      className={`w-full min-h-[48px] px-2.5 py-1.5 flex items-center gap-2.5 rounded-2xl border text-left transition-colors ${FOCUS} ${on ? TILE_ON.indigo : TILE_IDLE}`}
    >
      <svg viewBox="0 0 36 20" width="36" height="20" className={`shrink-0 ${on ? 'text-indigo-200' : 'text-slate-400'}`} aria-hidden="true">
        <path d="M0 6 C9 1 22 13 36 6 M0 15 C9 10 22 22 36 15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      </svg>
      <span className="flex-1 min-w-0">
        <span id={`${id}-name`} className="block text-sm font-bold leading-tight text-white">{label}</span>
        <span aria-hidden="true" className="block mt-0.5 text-xs leading-tight text-slate-400">{sub}</span>
      </span>
      <span aria-hidden="true" className={`w-[18px] h-[18px] shrink-0 rounded-full flex items-center justify-center ${on ? CHECK_ON.indigo : 'border-2 border-white/25'}`}>
        {on && <Check className="w-3 h-3 text-slate-950" strokeWidth={3.5} />}
      </span>
      <span id={`${id}-desc`} className="sr-only">{desc}</span>
    </button>
  );
}

// «En altura»: plegada, una fila; oberta, el que hi ha a dins. Neix oberta si en tens res encès, i el que l'usuari hi toqui
// dura mentre el menú és obert (en tancar-lo es desmunta).
function AloftFold({ id, title, summary, active, children }: { id: string; title: string; summary: string; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(active);
  // En obrir-la, el que en surt a sota de la vista (mòbils baixos, portàtils) puja: si no, el toc semblava que no fes res.
  const sectionRef = useRef<HTMLElement>(null);
  const openedByUserRef = useRef(false);
  useEffect(() => {
    if (open && openedByUserRef.current) sectionRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  return (
    <section ref={sectionRef} aria-labelledby={`${id}-title`} className="rounded-2xl bg-white/[0.035] border border-white/10">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          aria-labelledby={`${id}-title ${id}-summary`}
          onClick={() => { openedByUserRef.current = true; setOpen(!open); }}
          className={`w-full min-h-[52px] px-3 py-1.5 flex items-center gap-2.5 rounded-2xl text-left transition-colors hover:bg-white/[0.04] ${FOCUS}`}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className={`shrink-0 ${active ? 'text-cyan-300' : 'text-slate-400'}`} aria-hidden="true">
            <path d="M4 20h16M7 15h10M9 10h6M11 5h2" />
          </svg>
          <span className="flex-1 min-w-0">
            <span id={`${id}-title`} className="block text-sm font-bold leading-tight text-white">{title}</span>
            <span id={`${id}-summary`} className={`block mt-0.5 text-xs font-normal leading-tight ${active ? 'text-cyan-300' : 'text-slate-400'}`}>{summary}</span>
          </span>
          <ChevronDown className={`w-5 h-5 shrink-0 text-slate-400 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </h3>
      {open && <div id={`${id}-body`} className="px-3 pt-1 pb-3 space-y-2">{children}</div>}
    </section>
  );
}

export function RadarLayerMenu({
  showLayerMenu,
  setShowLayerMenu,
  activeBaseLayer,
  setActiveBaseLayer,
  overlays,
  toggleOverlay,
  cloudSource,
  setCloudSource,
  hdAgency,
  hdCovered,
  airmassSource,
  cloudSatellite = null,
  baseLayers,
  view = 'radar',
  span = 'radar',
  onPickBackdrop
}: RadarLayerMenuProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ids = {
    panel: `${uid}-panel`,
    title: `${uid}-title`,
    tabWeather: `${uid}-tab-weather`,
    tabMap: `${uid}-tab-map`,
    panelWeather: `${uid}-panel-weather`,
    panelMap: `${uid}-panel-map`,
    overlays: `${uid}-overlays`,
    backdrop: `${uid}-backdrop`,
    backdropDesc: `${uid}-backdrop-desc`,
    aloft: `${uid}-aloft`,
    aloftDesc: `${uid}-aloft-desc`,
    isobars: `${uid}-isobars`,
    mapStyle: `${uid}-map-style`,
    details: `${uid}-details`
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Pestanya oberta: es manté d'una obertura a l'altra (el component no es desmunta).
  const [tab, setTab] = useState<Tab>('weather');

  // Els «Núvols», com els tenies: en color si l'última vegada (d'ençà que el radar és obert) ho eren.
  const isColour = isHdSource(cloudSource);
  const cloudsInColourRef = useRef(isColour);
  useEffect(() => {
    if (isColour) cloudsInColourRef.current = true;
    else if (cloudSource === 'global') cloudsInColourRef.current = false;
  }, [isColour, cloudSource]);

  // Easter egg: tres tocs a "Nit" en menys d'un segon → Terra de Nit (NASA).
  const nightClickCountRef = useRef(0);
  const nightClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleNightEasterEgg = () => {
    toggleOverlay('night');

    nightClickCountRef.current += 1;

    if (nightClickCountRef.current >= 3) {
      if (activeBaseLayer === 'black_marble') {
        setActiveBaseLayer('dark');
      } else {
        setActiveBaseLayer('black_marble');
      }
      setShowLayerMenu(false);
      nightClickCountRef.current = 0;
    }

    if (nightClickTimerRef.current) {
      clearTimeout(nightClickTimerRef.current);
    }
    nightClickTimerRef.current = setTimeout(() => {
      nightClickCountRef.current = 0;
    }, 1000);
  };

  useEffect(() => {
    if (!showLayerMenu) return;

    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target)
      ) {
        setShowLayerMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      if (nightClickTimerRef.current) clearTimeout(nightClickTimerRef.current);
    };
  }, [showLayerMenu, setShowLayerMenu]);

  // Focus: en obrir, al panell (el teclat hi entra directament); en tancar,
  // si s'ha perdut (el panell ja no hi és), torna al botó de capes.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (showLayerMenu) {
      menuRef.current?.focus({ preventScroll: true });
    } else if (wasOpenRef.current && (!document.activeElement || document.activeElement === document.body)) {
      buttonRef.current?.focus({ preventScroll: true });
    }
    wasOpenRef.current = showLayerMenu;
  }, [showLayerMenu]);

  // A mòbil, lliscar el full cap avall des de la capçalera el tanca.
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const onHeaderTouchStart = (e: ReactTouchEvent) => {
    const touch = e.touches[0];
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
  };
  const onHeaderTouchEnd = (e: ReactTouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const touch = e.changedTouches[0];
    const dy = touch.clientY - start.y;
    if (dy > 48 && Math.abs(touch.clientX - start.x) < dy) setShowLayerMenu(false);
  };

  // --- Meteo: la imatge de fons ---
  // Amb la pluja a 6 dies no se'n veu cap: les dels satèl·lits són d'ara. La que té triada l'usuari no canvia.
  const isRainForecast = span === 'rain';
  const backdrop: Backdrop = isRainForecast || cloudSource === 'none' ? 'none'
    : cloudSource !== 'airmass' ? 'clouds'
    : overlays.airmassSurface ? TEMP_BACKDROPS[tempLevelOf(overlays)] : 'airmass';
  const isAloft = ALOFT_BACKDROPS.includes(backdrop);
  const temperatureName = t('cloudsTemperature', 'Temperatura');
  type BackdropOption = { value: Backdrop; label: string; sub?: string; prefix?: string };
  const mainOptions: BackdropOption[] = [
    { value: 'none', label: t('cloudsNone', 'Cap') },
    { value: 'clouds', label: t('cloudsGlobal', 'Núvols') },
    { value: 'temperature', label: temperatureName }
  ];
  const aloftOptions: BackdropOption[] = [
    { value: 'airmass', label: t('cloudsAirmass', "Masses d'aire") },
    { value: 'temp850', label: t('tempLevelMid', '850 hPa'), sub: t('tempLevelMidSub', '1.500 m'), prefix: temperatureName },
    { value: 'temp500', label: t('tempLevelUpper', '500 hPa'), sub: t('tempLevelUpperSub', '5.500 m'), prefix: temperatureName }
  ];
  const cloudsDesc = () => {
    if (isColour) {
      if (!hdCovered) return t('cloudsColourNoneDesc', "Aquí no hi arriba cap satèl·lit en color: es veu l'infraroig, una imatge cada hora");
      return hdAgency === 'himawari'
        ? t('cloudsColourIrDesc', { satellite: HD_NAMES[hdAgency], defaultValue: 'El satèl·lit {{satellite}} no té color: es veu en infraroig, una imatge cada 10 minuts' })
        : t('cloudsColourDesc', { satellite: HD_NAMES[hdAgency], defaultValue: 'Satèl·lit {{satellite}}, cada 10 minuts. De nit, en infraroig' });
    }
    // Meteosat a Europa i l'Àfrica; a la resta, l'IR global (useCloudSatellite).
    return cloudSatellite
      ? t('cloudsSatelliteDesc', { satellite: HD_NAMES[cloudSatellite], defaultValue: 'Satèl·lit {{satellite}} en infraroig, una imatge cada 10 minuts' })
      : t('cloudsGlobalDesc', 'Tot el món en infraroig, una imatge cada hora');
  };
  const backdropDesc = {
    none: isRainForecast
      ? t('cloudsRainForecastDesc', 'La pluja prevista es veu sense satèl·lit, que és d\'ara. Si en tries un, tornes al radar')
      : t('cloudsNoneDesc', 'Sense imatge de satèl·lit'),
    clouds: cloudsDesc(),
    temperature: t('cloudsAirmassSurfaceDesc', 'Temperatura a 2 m segons el model, hora a hora'),
    // MSG (Europa i Àfrica) cada 15 min, envoltat del mosaic de la resta del món, cada 3 h.
    airmass: airmassSource === 'msg'
      ? t('cloudsAirmassDesc', 'Aire fred, sec o càlid en altura (Airmass), una imatge cada 15 minuts; fora d\'Europa i Àfrica, cada 3 hores')
      : t('cloudsAirmassDescGlobal', 'Aire fred, sec o càlid en altura (Airmass), una imatge cada 3 hores'),
    // La de 850 o 500 hPa de l'ECMWF (cada 3 hores).
    temp850: t('cloudsMidTempDesc', "Temperatura a 850 hPa (uns 1.500 m) de l'ECMWF, cada 3 hores: la massa d'aire que arriba, amb les línies de 0 i -5 °C (neu) i de 20 °C (calor)"),
    temp500: t('cloudsUpperTempDesc', "Temperatura a 500 hPa (uns 5.500 m) de l'ECMWF, cada 3 hores: hi destaquen els embossaments d'aire fred")
  }[backdrop];
  const setCloudsInColour = (colour: boolean) => setCloudSource(colour ? hdAgency : 'global');
  const selectBackdrop = (next: Backdrop) => {
    if (next === backdrop) return;
    if (next === 'none') {
      setCloudSource('none');
    } else if (next === 'clouds') {
      setCloudsInColour(cloudsInColourRef.current);
    } else {
      setCloudSource('airmass');
      if (overlays.airmassSurface !== (next !== 'airmass')) toggleOverlay('airmassSurface');
      if (next !== 'airmass') {
        // Els dos nivells en altura són dos interruptors (Overlays): en triar-ne un, l'altre s'apaga.
        if (overlays.temperatureUpper !== (next === 'temp500')) toggleOverlay('temperatureUpper');
        if (overlays.temperatureMid !== (next === 'temp850')) toggleOverlay('temperatureMid');
      }
    }
    onPickBackdrop?.(next);
  };
  const renderBackdrops = (options: BackdropOption[]) => options.map((option, i) => (
    <PictureOption
      key={option.value}
      label={option.label}
      sub={option.sub}
      prefix={option.prefix}
      picture={PICTURES[option.value]}
      selected={backdrop === option.value}
      // Amb la triada a l'altre grup, s'hi entra per la primera.
      tabbable={options.some(({ value }) => value === backdrop) ? backdrop === option.value : i === 0}
      onSelect={() => selectBackdrop(option.value)}
      onKeyDown={(e) => moveWithArrows(e, i, options.length, (next) => selectBackdrop(options[next].value))}
    />
  ));

  // --- Rajoles ---
  // Isobares i isohipses són la mateixa capa (`isobars`) a dos nivells (`isobarsUpper`). Al menú del radar són dues: en
  // encendre'n una, l'altra es treu. Al del vent, una rajola i el selector del nivell.
  const isWindMenu = view === 'wind';
  const hasIsobars = overlays.isobars && (isWindMenu || !overlays.isobarsUpper);
  const hasIsohypses = overlays.isobars && overlays.isobarsUpper;
  const togglePressure = (upper: boolean) => {
    if (overlays.isobarsUpper !== upper) toggleOverlay('isobarsUpper');
    if (!overlays.isobars || overlays.isobarsUpper === upper) toggleOverlay('isobars');
  };
  type TileItem = { key: OverlayToggleKey; icon: IconType; label: string; sub: string; desc: string; accent: Accent };
  const weatherItems: TileItem[] = [
    {
      key: 'precip', icon: CloudRain, label: t('layerRain', 'Pluja'), accent: 'cyan',
      ...(span === 'forecast'
        ? { sub: t('layerRainForecastSub', 'Previsió'), desc: t('layerRainInsteadDesc', 'La pluja prevista, en lloc de la temperatura') }
        : isRainForecast
        ? { sub: t('layerRainForecastSub', 'Previsió'), desc: t('layerRainForecastDesc', 'On plourà o nevarà a l\'hora de la barra, segons el model') }
        : { sub: t('layerRainSub', 'Radar'), desc: t('layerRainDesc', 'On plou o neva ara, segons el radar') })
    },
    { key: 'lightning', icon: Zap, label: t('layerLightningShort', 'Llamps'), sub: t('layerLightningSub', 'En directe'), desc: t('layerLightningDesc', 'Descàrregues dels darrers minuts'), accent: 'amber' },
    { key: 'isobars', icon: Gauge, label: t('layerIsobarsShort', 'Isobares'), sub: t('layerIsobarsSub', 'Pressió'), desc: t('layerIsobarsDesc', "La pressió a nivell del mar, de l'ECMWF: més línies com més t'hi acostes"), accent: 'indigo' }
  ];
  const detailItems: TileItem[] = [
    { key: 'night', icon: Moon, label: t('layerNightShort', 'Nit'), sub: t('layerNightSub', 'Ombra de la nit'), desc: t('layerNightDesc', 'Enfosqueix on ja és de nit'), accent: 'indigo' },
    { key: 'labels', icon: TypeIcon, label: t('layerLabelsShort', 'Noms'), sub: t('layerLabelsSub', 'Ciutats i països'), desc: t('layerLabelsDesc', 'Noms de ciutats, regions i països'), accent: 'white' },
    { key: 'terrain3D', icon: Mountain, label: t('layerTerrainShort', 'Relleu 3D'), sub: t('layerTerrainSub', 'Muntanyes'), desc: t('layerTerrainDesc', 'Aixeca les muntanyes i inclina el mapa'), accent: 'emerald' },
    { key: 'nasaReal', icon: Camera, label: t('layerNasaShort', 'Foto NASA'), sub: t('layerNasaSub', 'Color real'), desc: t('layerNasaDesc', 'Color real del darrer dia complet, no en directe'), accent: 'cyan' },
    { key: 'nasaFires', icon: Flame, label: t('layerFiresShort', 'Focs'), sub: t('layerFiresSub', 'Del dia abans'), desc: t('layerFiresDesc', 'Incendis detectats per satèl·lit el dia abans'), accent: 'orange' }
  ];
  // Al mapa de vent, només el que s'hi veu: els colors del vent tapen el mapa (86 % d'opacitat), i la nit, els focs o
  // l'estil del mapa quedaven a sota sense notar-se (el Clar, a més, aclaria els colors i enfosquia les isobares).
  const WIND_KEYS: OverlayToggleKey[] = ['isobars', 'labels', 'terrain3D'];
  const windItems = [...weatherItems, ...detailItems].filter((item) => WIND_KEYS.includes(item.key));
  // Amb la temperatura o la pluja a 6 dies, les que són d'ara mateix ho diuen i no es poden tocar (temperatureForecastOverlays,
  // rainForecastOverlays). Amb el satèl·lit de 24 h, tampoc les que només tenen imatges de les últimes hores (satelliteHistoryOverlays).
  // La pluja sí que es pot tocar amb la temperatura a 6 dies: també té previsió, però no alhora, i en ocupa el lloc.
  const isRainInstead = (key: OverlayToggleKey) => span === 'forecast' && key === 'precip';
  const isUnavailable = (key: OverlayToggleKey) => !isRainInstead(key) && (
    (span === 'forecast' && FORECAST_HIDDEN_LAYERS.includes(key)) || (isRainForecast && RAIN_FORECAST_HIDDEN_LAYERS.includes(key))
    || (span === 'history' && HISTORY_HIDDEN_LAYERS.includes(key)));
  const unavailableText = t('layerNowOnly', 'Només a «Ara»');
  const isOn = (key: OverlayToggleKey) => (key === 'isobars' ? hasIsobars : overlays[key] && !isUnavailable(key) && !isRainInstead(key));
  const pressTile = (key: OverlayToggleKey) => {
    if (key === 'night') handleNightEasterEgg();
    else if (key === 'isobars' && !isWindMenu) togglePressure(false);
    else if (isRainInstead(key)) {
      if (!overlays.precip) toggleOverlay('precip');
      setCloudSource('none');
    } else toggleOverlay(key);
  };
  const renderTile = (item: TileItem) => (
    <LayerTile
      key={item.key}
      id={`${uid}-${item.key}`}
      icon={item.icon}
      label={item.label}
      sub={isUnavailable(item.key) ? unavailableText : item.sub}
      desc={isUnavailable(item.key) ? unavailableText : item.desc}
      accent={item.accent}
      on={isOn(item.key)}
      unavailable={isUnavailable(item.key)}
      onClick={() => pressTile(item.key)}
    />
  );

  // --- Mapa: l'estil ---
  const baseKeys = (Object.keys(baseLayers) as BaseLayerType[]).filter((key) => key !== 'black_marble'); // l'easter egg no surt al menú
  const baseSelected = activeBaseLayer !== 'black_marble'; // amb la Terra de Nit no n'hi ha cap de triat

  // Número al botó i a la pestanya Meteo: quantes capes del temps hi ha enceses (la imatge de fons, una). Al mapa de vent,
  // les que s'hi veuen (isobares, noms i relleu): la resta són del radar i no s'hi compten.
  const shown = view === 'wind' ? windViewOverlays(overlays)
    : span === 'forecast' ? temperatureForecastOverlays(overlays)
    : isRainForecast ? { ...rainForecastOverlays(overlays), precip: true } : span === 'history' ? satelliteHistoryOverlays(overlays) : overlays;
  const thumbRain = shown.precip && isRainForecast ? 'forecast' : shown.precip;
  const activeCount = view === 'wind' ? countWindLayers(shown) : countWeatherLayers(shown);
  const activeLabel = t('layersActiveCount', {
    count: activeCount,
    defaultValue_one: '{{count}} capa activa',
    defaultValue_other: '{{count}} capes actives'
  });
  const activeShort = (count: number) =>
    count === 0
      ? t('layersTabNone', 'Cap activa')
      : t('layersTabActive', { count, defaultValue_one: '{{count}} activa', defaultValue_other: '{{count}} actives' });

  // Pestanyes: una miniatura del que tens triat, el nom i, a sota, l'estat. A Meteo, quantes capes hi ha enceses («3
  // actives»: abans era un número sol, que no deia de què); a Mapa, l'estil del mapa.
  const tabs: { key: Tab; id: string; panelId: string; thumb: ReactNode; label: string; sub: string }[] = [
    {
      key: 'weather', id: ids.tabWeather, panelId: ids.panelWeather, label: t('layersTabWeather', 'Meteo'),
      thumb: <WeatherTabThumb backdrop={backdrop} wind={view === 'wind'} rain={thumbRain} lightning={shown.lightning} isobars={shown.isobars} />,
      sub: activeShort(activeCount)
    },
    {
      key: 'map', id: ids.tabMap, panelId: ids.panelMap, label: t('layersTabMap', 'Mapa'),
      thumb: <MapTabThumb base={activeBaseLayer} labels={overlays.labels} />,
      sub: baseLayers[activeBaseLayer]?.name ?? ''
    }
  ];
  // Al vent, el nivell de les isobares: la pressió a nivell del mar o les isohipses de 500 hPa. Al radar, són a «En altura».
  const isobarLevel = (
    <div className="space-y-1.5">
      <h3 id={ids.isobars} className="text-xs font-semibold text-slate-300">{t('layerIsobarsShort', 'Isobares')}</h3>
      <Segmented
        label={t('isobarLevelLabel', 'Nivell de pressió')}
        accent="indigo"
        options={[
          { value: false, label: t('isobarLevelSurface', 'En superfície') },
          { value: true, label: t('isobarLevelUpper', 'Isohipses · 500 hPa') }
        ]}
        value={overlays.isobarsUpper}
        onChange={() => toggleOverlay('isobarsUpper')}
      />
    </div>
  );
  // Què hi ha encès a «En altura», per llegir-ho sense obrir-la.
  const isohypsesName = t('layerIsohypsesShort', 'Isohipses');
  const aloftActive = [aloftOptions.find(({ value }) => value === backdrop)?.label, hasIsohypses && isohypsesName].filter(Boolean).join(' · ');
  const panelClass =
    'flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-[max(env(safe-area-inset-bottom,16px),16px)] space-y-4 [scrollbar-width:thin] [scrollbar-color:rgba(6,182,212,0.4)_transparent]';

  // El color de la pestanya triada, el del mapa que es veu: verd al de vent, cian al radar (com Radar i Vent a dalt).
  const tabAccent = view === 'wind'
    ? { on: 'bg-emerald-500/[0.14] border-emerald-400/70', text: 'text-emerald-300', ring: 'focus-visible:ring-emerald-300/90', badge: 'bg-emerald-400', open: 'border-emerald-400' }
    : { on: 'bg-cyan-500/[0.14] border-cyan-400/70', text: 'text-cyan-300', ring: 'focus-visible:ring-cyan-300/90', badge: 'bg-cyan-400', open: 'border-cyan-400' };

  return (
    // Mòbil: aquest contenidor no es posiciona; el botó i el full es col·loquen
    // respecte del mapa. A partir de `sm`: a dalt a la dreta, el panell a
    // l'esquerra del botó i alineat amb ell (sota, en un portàtil de 768 px
    // d'alt, no hi cabia sense scroll). Sempre s'atura 110 px abans de baix:
    // el mapa no passa mai de 1.280 px d'ample i, amb un panell de 400 px, a
    // qualsevol amplada tocaria els controls de reproducció (450 px, centrats).
    <div className="sm:absolute sm:top-[max(env(safe-area-inset-top,16px),16px)] sm:right-[max(env(safe-area-inset-right,16px),16px)] sm:bottom-[110px] sm:z-[1010] sm:flex sm:flex-row-reverse sm:items-start sm:gap-2 sm:pointer-events-none">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setShowLayerMenu(!showLayerMenu)}
        // Una miniatura del que tens encès (la mateixa de la pestanya Meteo), amb «Capes» i la icona de capes a sota: la
        // icona sola no deia què era, i el número sol no deia de què. La icona és la de la insígnia del Radar a la barra de
        // pestanyes de l'app. Vora blanca perquè no es confongui amb el mapa; amb el menú obert, del color del mapa.
        className={`absolute top-[max(env(safe-area-inset-top,16px),16px)] right-[max(env(safe-area-inset-right,16px),16px)] z-[1010] sm:relative sm:z-auto shrink-0 pointer-events-auto w-[60px] h-[60px] sm:w-16 sm:h-16 rounded-2xl border-2 bg-slate-900 transition-colors duration-200 shadow-[0_8px_32px_rgba(0,0,0,0.8)] active:scale-95 ${FOCUS} ${
          showLayerMenu ? tabAccent.open : 'border-white/80 hover:border-white'
        }`}
        title={t('layerControl')}
        aria-label={`${t('layerControl')} · ${activeLabel}`}
        aria-expanded={showLayerMenu}
        aria-controls={showLayerMenu ? ids.panel : undefined}
      >
        <span aria-hidden="true" className="absolute inset-0 rounded-[14px] overflow-hidden">
          <WeatherTabThumb
            backdrop={backdrop}
            wind={view === 'wind'}
            rain={thumbRain}
            lightning={shown.lightning}
            isobars={shown.isobars}
            className="absolute inset-0"
          />
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 py-0.5 bg-black/75 text-[11px] font-bold leading-tight text-white">
            <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
            {t('layersTitle', 'Capes')}
          </span>
        </span>
        {activeCount > 0 && (
          <span
            aria-hidden="true"
            data-testid="layers-active-count"
            className={`absolute -top-2 -right-2 min-w-[20px] h-5 px-1 rounded-full ${tabAccent.badge} text-slate-950 text-[11px] font-black leading-5 text-center shadow-[0_2px_6px_rgba(0,0,0,0.6)]`}
          >
            {activeCount}
          </span>
        )}
      </button>

      {showLayerMenu && (
        <div
          ref={menuRef}
          id={ids.panel}
          role="dialog"
          aria-labelledby={ids.title}
          tabIndex={-1}
          className="absolute inset-x-0 bottom-0 z-[1010] max-h-[calc(100%-76px)] sm:static sm:z-auto sm:w-[400px] sm:max-w-[calc(100vw-120px)] sm:max-h-full sm:min-h-0 pointer-events-auto flex flex-col bg-slate-950 border-t sm:border border-white/15 rounded-t-[1.6rem] sm:rounded-3xl shadow-[0_-16px_48px_rgba(0,0,0,0.55)] sm:shadow-[0_24px_64px_rgba(0,0,0,0.7)] outline-none"
        >
          <h2 id={ids.title} className="sr-only">{view === 'wind' ? t('windLayersTitle', 'Capes del vent') : t('layersTitle', 'Capes')}</h2>

          {/* Capçalera: les dues pestanyes (al vent, el títol: només hi ha un grup) i el botó de tancar (a mòbil, també
              la nansa per lliscar avall). */}
          <div className="shrink-0 px-4 pt-2 pb-3 sm:pt-3" onTouchStart={onHeaderTouchStart} onTouchEnd={onHeaderTouchEnd}>
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25 sm:hidden" aria-hidden="true" />
            <div className="flex items-center gap-2">
              {view === 'wind' ? (
                <div aria-hidden="true" className="flex-1 min-w-0 min-h-[52px] flex items-center gap-2.5">
                  <WeatherTabThumb backdrop={backdrop} wind rain={false} lightning={false} isobars={shown.isobars} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm leading-tight font-bold text-white">{t('windLayersTitle', 'Capes del vent')}</span>
                    <span className="block mt-0.5 text-[11.5px] leading-snug text-emerald-300">{activeShort(activeCount)}</span>
                  </span>
                </div>
              ) : (
              <div role="tablist" aria-label={t('layersTitle', 'Capes')} className="flex-1 min-w-0 grid grid-cols-2 gap-2">
                {tabs.map(({ key, id, panelId, thumb, label, sub }, i) => {
                  const selected = tab === key;
                  return (
                    <button
                      key={key}
                      id={id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={panelId}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setTab(key)}
                      onKeyDown={(e) => moveWithArrows(e, i, tabs.length, (next) => setTab(tabs[next].key))}
                      className={`min-h-[52px] min-w-0 p-1.5 pr-2 flex items-center gap-2 max-[359px]:gap-1.5 rounded-2xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 ${tabAccent.ring} ${
                        selected ? `${tabAccent.on} text-white` : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07] hover:border-white/20'
                      }`}
                    >
                      {thumb}
                      <span className="min-w-0">
                        <span className="block truncate text-sm leading-tight font-bold">{label}</span>{' '}
                        <span className={`block mt-0.5 text-[11.5px] leading-snug ${selected ? tabAccent.text : 'text-slate-400'}`}>{sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              )}
              <button
                type="button"
                onClick={() => setShowLayerMenu(false)}
                className={`-mr-2 w-11 h-11 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors ${FOCUS}`}
                aria-label={t('closeLayerMenu', 'Tancar menú de capes')}
              >
                <CloseIcon className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {view === 'wind' ? (
            <div className={panelClass}>
              <section aria-labelledby={ids.overlays}>
                <SectionTitle id={ids.overlays}>{t('windLayersOverTitle', 'A sobre del vent')}</SectionTitle>
                <div className="grid grid-cols-3 gap-2">{windItems.map(renderTile)}</div>
              </section>
              {overlays.isobars && <section className="rounded-2xl bg-white/[0.035] border border-white/10 p-3">{isobarLevel}</section>}
            </div>
          ) : tab === 'weather' ? (
            <div id={ids.panelWeather} role="tabpanel" aria-labelledby={ids.tabWeather} className={panelClass}>
              {/* Capes que se sumen damunt del mapa */}
              <section aria-labelledby={ids.overlays}>
                <SectionTitle id={ids.overlays}>{t('layersOverlaysTitle', 'A sobre del mapa')}</SectionTitle>
                <div className="grid grid-cols-3 gap-2">{weatherItems.map(renderTile)}</div>
              </section>

              {/* Imatge de fons: una sola alhora */}
              <section>
                <SectionTitle
                  id={ids.backdrop}
                  note={<span className="text-[11px] font-semibold text-slate-400">{t('layersOneAtATime', 'Una alhora')}</span>}
                >
                  {t('layersBackdropTitle', 'Imatge de fons')}
                </SectionTitle>
                <div role="radiogroup" aria-labelledby={ids.backdrop} aria-describedby={isAloft ? undefined : ids.backdropDesc} className="grid grid-cols-3 gap-2">
                  {renderBackdrops(mainOptions)}
                </div>
                {!isAloft && (
                  <p id={ids.backdropDesc} className="mt-2 px-0.5 text-xs leading-snug text-slate-400">
                    {backdropDesc}
                  </p>
                )}
                {backdrop === 'clouds' && (
                  <div className="mt-2">
                    <Segmented
                      label={t('cloudsModeLabel', 'Com es veuen els núvols')}
                      options={[
                        { value: false, label: t('cloudsModeIr', 'Infraroig'), sub: t('cloudsModeIrSub', 'es veu el mapa') },
                        { value: true, label: t('cloudsModeColour', 'Color'), sub: t('cloudsModeColourSub', 'com una foto') }
                      ]}
                      value={isColour}
                      onChange={setCloudsInColour}
                    />
                  </div>
                )}
              </section>

              <AloftFold
                id={ids.aloft}
                title={t('layersAloftTitle', 'En altura')}
                summary={aloftActive || t('layersAloftSub', "Masses d'aire, 850 i 500 hPa")}
                active={aloftActive !== ''}
              >
                <div role="radiogroup" aria-labelledby={`${ids.aloft}-title`} aria-describedby={isAloft ? ids.aloftDesc : undefined} className="grid grid-cols-3 gap-2">
                  {renderBackdrops(aloftOptions)}
                </div>
                {isAloft && <p id={ids.aloftDesc} className="px-0.5 text-xs leading-snug text-slate-400">{backdropDesc}</p>}
                <IsohypsesRow
                  id={`${uid}-isohypses`}
                  label={isohypsesName}
                  sub={t('layerIsohypsesSub', 'Altura dels 500 hPa')}
                  desc={t('layerIsohypsesDesc', "L'altura del nivell de 500 hPa, de l'ECMWF, en decàmetres: hi surten les vaguades, les dorsals i les DANA")}
                  on={hasIsohypses}
                  onClick={() => togglePressure(true)}
                />
              </AloftFold>
            </div>
          ) : (
            <div id={ids.panelMap} role="tabpanel" aria-labelledby={ids.tabMap} className={panelClass}>
              {/* Estil del mapa: un sol */}
              <section>
                <SectionTitle id={ids.mapStyle}>{t('layersMapStyleTitle', 'Estil del mapa')}</SectionTitle>
                <div role="radiogroup" aria-labelledby={ids.mapStyle} className="grid grid-cols-4 gap-2">
                  {baseKeys.map((key, i) => (
                    <PictureOption
                      key={key}
                      tall
                      label={baseLayers[key].name}
                      picture={PICTURES[key]}
                      coast={COAST_COLOR[key]}
                      selected={activeBaseLayer === key}
                      tabbable={baseSelected ? activeBaseLayer === key : i === 0}
                      onSelect={() => setActiveBaseLayer(key)}
                      onKeyDown={(e) => moveWithArrows(e, i, baseKeys.length, (next) => setActiveBaseLayer(baseKeys[next]))}
                    />
                  ))}
                </div>
              </section>

              {/* Detalls del mapa: se sumen */}
              <section aria-labelledby={ids.details}>
                <SectionTitle id={ids.details}>{t('layersDetailsTitle', 'Detalls')}</SectionTitle>
                <div className="grid grid-cols-3 gap-2">{detailItems.map(renderTile)}</div>
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
