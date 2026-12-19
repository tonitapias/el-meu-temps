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
  CloudSun,
  Type as TypeIcon,
  Flame,
  Mountain,
  Zap,
  MapPin,
  Gauge,
  Map as MapIcon,
  Check
} from 'lucide-react';
import { useTranslation } from '../../i18n';
import {
  BaseLayerType,
  BaseLayerConfig,
  Overlays,
  CloudSource,
  type AirmassSource,
  HdAgency,
  OverlayToggleKey
} from '../../utils/radarPhysics';
import { countActiveLayers } from '../../utils/radarLayerPrefs';

// Menú de capes del radar, en dues pestanyes que responen dues preguntes:
// - Temps: quin temps vull veure. A dalt, les capes que se sumen damunt del
//   mapa (pluja, llamps, isobares), com a rajoles que s'encenen i s'apaguen.
//   A sota, la imatge de fons, que és una sola alhora (cap, núvols, núvols HD,
//   masses d'aire o temperatura). Les opcions de la capa triada (satèl·lit HD,
//   nivell de les isobares) surten sempre al mateix lloc, en un requadre a sota.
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
  // Satèl·lit HD que cobreix la ubicació consultada (hdAgencyForPoint).
  homeHdAgency: HdAgency;
  // Font d'Airmass de la ubicació consultada (airmassSourceForPoint).
  homeAirmassSource: AirmassSource;
  baseLayers: Record<BaseLayerType, BaseLayerConfig>;
  // Quin mapa es veu: el radar o el mapa de vent. Per defecte, el radar.
  view?: RadarMenuView;
}

type Accent = 'cyan' | 'amber' | 'indigo' | 'orange' | 'emerald' | 'white';
type Tab = 'weather' | 'map';
// La imatge de fons, tal com la tria l'usuari. «Temperatura» són les masses
// d'aire en superfície (cloudSource 'airmass' + overlays.airmassSurface).
type Backdrop = 'none' | 'global' | 'hd' | 'airmass' | 'temperature';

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
  global: {
    background:
      'radial-gradient(circle at 25% 35%,rgba(255,255,255,0.7),transparent 42%),radial-gradient(circle at 72% 62%,rgba(255,255,255,0.5),transparent 46%),#1b2433'
  },
  hd: {
    background:
      'radial-gradient(circle at 28% 38%,rgba(255,255,255,0.95),transparent 28%),radial-gradient(circle at 70% 55%,rgba(226,240,255,0.85),transparent 32%),radial-gradient(circle at 48% 88%,rgba(255,255,255,0.55),transparent 28%),#22324a'
  },
  airmass: { background: 'linear-gradient(120deg,#b0306a,#7a3fb0 35%,#2f7d4b 62%,#c29a3a 92%)' },
  temperature: { background: 'linear-gradient(90deg,#3b5bdb,#22b8cf 30%,#fcc419 58%,#f76707 82%,#c92a2a)' }
};
const COAST_COLOR: Partial<Record<BaseLayerType, string>> = {
  dark: '#46536a',
  light: '#9aa3ad',
  relief: 'rgba(255,255,255,0.7)',
  sat_optic: 'rgba(255,255,255,0.55)'
};

const HD_AGENCIES: HdAgency[] = ['meteosat', 'goes', 'himawari'];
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
  radarOnly,
  radarOnlyLabel,
  onClick
}: {
  id: string;
  icon: IconType;
  label: string;
  sub: string;
  desc: string;
  accent: Accent;
  on: boolean;
  radarOnly: boolean;
  radarOnlyLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-desc`}
      title={desc}
      onClick={onClick}
      className={`min-h-[88px] p-2.5 flex flex-col justify-between gap-2 rounded-2xl border text-left transition-colors ${FOCUS} ${on ? TILE_ON[accent] : TILE_IDLE} ${radarOnly ? 'border-dashed' : ''}`}
    >
      <span aria-hidden="true" className={`flex items-start justify-between ${radarOnly ? 'opacity-45' : ''}`}>
        <span className={`w-8 h-8 rounded-full border flex items-center justify-center ${on ? ICON_ON[accent] : ICON_IDLE}`}>
          <Icon className="w-4 h-4" />
        </span>
        <span className={`w-[18px] h-[18px] rounded-full flex items-center justify-center ${on ? CHECK_ON[accent] : 'border-2 border-white/25'}`}>
          {on && <Check className="w-3 h-3 text-slate-950" strokeWidth={3.5} />}
        </span>
      </span>
      <span className="min-w-0">
        <span id={`${id}-name`} className="block text-sm font-bold leading-tight text-white">{label}</span>
        <span aria-hidden="true" className={`block mt-0.5 text-xs leading-tight ${radarOnly ? 'text-amber-200' : 'text-slate-400'}`}>
          {radarOnly ? radarOnlyLabel : sub}
        </span>
      </span>
      <span id={`${id}-desc`} className="sr-only">{radarOnly ? `${radarOnlyLabel}. ${desc}` : desc}</span>
    </button>
  );
}

// Opció que és una sola alhora: una imatge amb el nom (role="radio").
function PictureOption({
  label,
  picture,
  coast,
  selected,
  tabbable,
  dimmed,
  tall,
  onSelect,
  onKeyDown
}: {
  label: string;
  picture: CSSProperties;
  coast?: string;
  selected: boolean;
  // El que rep el focus amb Tab: l'opció triada (o la primera, si no n'hi ha cap).
  tabbable: boolean;
  dimmed?: boolean;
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
      <span aria-hidden="true" className={`absolute inset-0 ${dimmed ? 'opacity-35' : ''}`} style={picture}>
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
        {label}
      </span>
    </button>
  );
}

// Dues o tres opcions de text en una càpsula (role="radiogroup").
function Segmented<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
  accent = 'cyan'
}: {
  label: string;
  options: { value: T; label: string }[];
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
          </button>
        );
      })}
    </div>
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
  homeHdAgency,
  homeAirmassSource,
  baseLayers,
  view = 'radar'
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
    hd: `${uid}-hd`,
    isobars: `${uid}-isobars`,
    mapStyle: `${uid}-map-style`,
    details: `${uid}-details`
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Pestanya oberta: es manté d'una obertura a l'altra (el component no es desmunta).
  const [tab, setTab] = useState<Tab>('weather');

  // Últim satèl·lit HD triat: "Núvols HD" hi torna; si no n'hi ha, el de la ubicació.
  const lastHdRef = useRef<HdAgency | null>(null);
  const isHd = cloudSource === 'meteosat' || cloudSource === 'goes' || cloudSource === 'himawari';
  useEffect(() => {
    if (cloudSource === 'meteosat' || cloudSource === 'goes' || cloudSource === 'himawari') lastHdRef.current = cloudSource;
  }, [cloudSource]);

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

  const radarOnly = view === 'wind';
  const radarOnlyLabel = t('layerRadarOnly', 'Només al radar');

  // --- Temps: la imatge de fons ---
  const backdrop: Backdrop = isHd ? 'hd' : cloudSource === 'airmass' ? (overlays.airmassSurface ? 'temperature' : 'airmass') : cloudSource === 'global' ? 'global' : 'none';
  const backdropOptions: { value: Backdrop; label: string }[] = [
    { value: 'none', label: t('cloudsNone', 'Cap') },
    { value: 'global', label: t('cloudsGlobal', 'Núvols') },
    { value: 'hd', label: t('cloudsHd', 'Núvols HD') },
    { value: 'airmass', label: t('cloudsAirmass', "Masses d'aire") },
    { value: 'temperature', label: t('cloudsTemperature', 'Temperatura') }
  ];
  const backdropDesc = {
    none: t('cloudsNoneDesc', 'Sense imatge de satèl·lit'),
    global: t('cloudsGlobalDesc', 'Tot el món en infraroig, una imatge cada hora'),
    hd: t('cloudsHdDesc', 'Més nitidesa, una imatge cada 10 minuts'),
    // «Masses d'aire» (Airmass): MSG (Europa i Àfrica) cada 15 min; el mosaic
    // de la resta del món, cada 3 h. «Temperatura»: la de 2 m del model.
    airmass: homeAirmassSource === 'msg'
      ? t('cloudsAirmassDesc', 'Aire fred, sec o càlid en alçada (Airmass), una imatge cada 15 minuts')
      : t('cloudsAirmassDescGlobal', 'Aire fred, sec o càlid en alçada (Airmass), una imatge cada 3 hores'),
    temperature: t('cloudsAirmassSurfaceDesc', 'Temperatura a 2 m segons el model, hora a hora')
  }[backdrop];
  const selectBackdrop = (next: Backdrop) => {
    if (next === backdrop) return;
    if (next === 'hd') {
      setCloudSource(lastHdRef.current ?? homeHdAgency);
    } else if (next === 'airmass' || next === 'temperature') {
      setCloudSource('airmass');
      if (overlays.airmassSurface !== (next === 'temperature')) toggleOverlay('airmassSurface');
    } else {
      setCloudSource(next);
    }
  };

  const hdRegions: Record<HdAgency, string> = {
    meteosat: t('hdRegionMeteosat', 'Europa i Àfrica'),
    goes: t('hdRegionGoes', 'Amèrica'),
    himawari: t('hdRegionHimawari', 'Àsia i Pacífic')
  };
  const hdModeAvailable = cloudSource === 'meteosat' || cloudSource === 'goes';

  // --- Rajoles ---
  type TileItem = { key: OverlayToggleKey; icon: IconType; label: string; sub: string; desc: string; accent: Accent; radarOnly?: boolean };
  const weatherItems: TileItem[] = [
    { key: 'precip', icon: CloudRain, label: t('layerRain', 'Pluja'), sub: t('layerRainSub', 'Radar'), desc: t('layerRainDesc', 'On plou o neva ara, segons el radar'), accent: 'cyan', radarOnly: true },
    { key: 'lightning', icon: Zap, label: t('layerLightningShort', 'Llamps'), sub: t('layerLightningSub', 'En directe'), desc: t('layerLightningDesc', 'Descàrregues dels darrers minuts'), accent: 'amber', radarOnly: true },
    { key: 'isobars', icon: Gauge, label: t('layerIsobarsShort', 'Isobares'), sub: t('layerIsobarsSub', 'Pressió'), desc: t('layerIsobarsDesc', "Pressió de l'ECMWF, a nivell del mar o en alçada (500 hPa): més línies com més t'hi acostes"), accent: 'indigo' }
  ];
  const detailItems: TileItem[] = [
    { key: 'night', icon: Moon, label: t('layerNightShort', 'Nit'), sub: t('layerNightSub', 'Ombra de la nit'), desc: t('layerNightDesc', 'Enfosqueix on ja és de nit'), accent: 'indigo' },
    { key: 'labels', icon: TypeIcon, label: t('layerLabelsShort', 'Noms'), sub: t('layerLabelsSub', 'Ciutats i països'), desc: t('layerLabelsDesc', 'Noms de ciutats, regions i països'), accent: 'white' },
    { key: 'terrain3D', icon: Mountain, label: t('layerTerrainShort', 'Relleu 3D'), sub: t('layerTerrainSub', 'Muntanyes'), desc: t('layerTerrainDesc', 'Aixeca les muntanyes i inclina el mapa'), accent: 'emerald' },
    { key: 'nasaReal', icon: Camera, label: t('layerNasaShort', 'Foto NASA'), sub: t('layerNasaSub', 'Color real'), desc: t('layerNasaDesc', 'Color real del darrer dia complet, no en directe'), accent: 'cyan', radarOnly: true },
    { key: 'nasaFires', icon: Flame, label: t('layerFiresShort', 'Focs'), sub: t('layerFiresSub', 'Del dia abans'), desc: t('layerFiresDesc', 'Incendis detectats per satèl·lit el dia abans'), accent: 'orange' }
  ];
  const renderTile = (item: TileItem) => (
    <LayerTile
      key={item.key}
      id={`${uid}-${item.key}`}
      icon={item.icon}
      label={item.label}
      sub={item.sub}
      desc={item.desc}
      accent={item.accent}
      on={overlays[item.key]}
      radarOnly={radarOnly && !!item.radarOnly}
      radarOnlyLabel={radarOnlyLabel}
      onClick={() => (item.key === 'night' ? handleNightEasterEgg() : toggleOverlay(item.key))}
    />
  );

  // --- Mapa: l'estil ---
  const baseKeys = (Object.keys(baseLayers) as BaseLayerType[]).filter((key) => key !== 'black_marble'); // l'easter egg no surt al menú
  const baseSelected = activeBaseLayer !== 'black_marble'; // amb la Terra de Nit no n'hi ha cap de triat

  // Número al botó i a cada pestanya: quantes capes hi ha enceses (la imatge de fons, una).
  const activeCount = countActiveLayers(overlays);
  const weatherCount = [overlays.precip, overlays.lightning, overlays.isobars, cloudSource !== 'none'].filter(Boolean).length;
  const mapCount = activeCount - weatherCount;
  const activeLabel = t('layersActiveCount', {
    count: activeCount,
    defaultValue_one: '{{count}} capa activa',
    defaultValue_other: '{{count}} capes actives'
  });

  const tabs: { key: Tab; id: string; panelId: string; icon: IconType; label: string; count: number }[] = [
    { key: 'weather', id: ids.tabWeather, panelId: ids.panelWeather, icon: CloudSun, label: t('layersTabWeather', 'Temps'), count: weatherCount },
    { key: 'map', id: ids.tabMap, panelId: ids.panelMap, icon: MapIcon, label: t('layersTabMap', 'Mapa'), count: mapCount }
  ];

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
        className={`absolute top-[max(env(safe-area-inset-top,16px),16px)] right-[max(env(safe-area-inset-right,16px),16px)] z-[1010] sm:relative sm:z-auto shrink-0 pointer-events-auto p-3.5 sm:p-4 rounded-2xl border transition-colors duration-200 shadow-[0_8px_32px_rgba(0,0,0,0.8)] active:scale-95 ${FOCUS} ${
          showLayerMenu
            ? 'bg-cyan-950/90 border-cyan-400 text-cyan-300'
            : 'bg-black/75 border-white/15 text-slate-200 hover:bg-black/85 hover:text-white hover:border-white/30'
        }`}
        title={t('layerControl')}
        aria-label={`${t('layerControl')} · ${activeLabel}`}
        aria-expanded={showLayerMenu}
        aria-controls={showLayerMenu ? ids.panel : undefined}
      >
        <Layers className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
        {activeCount > 0 && (
          <span
            aria-hidden="true"
            data-testid="layers-active-count"
            className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-cyan-400 text-slate-950 text-[11px] font-black leading-5 text-center shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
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
          <h2 id={ids.title} className="sr-only">{t('layersTitle', 'Capes')}</h2>

          {/* Capçalera: les dues pestanyes i el botó de tancar (a mòbil, també la nansa per lliscar avall). */}
          <div className="shrink-0 px-4 pt-2 pb-3 sm:pt-3" onTouchStart={onHeaderTouchStart} onTouchEnd={onHeaderTouchEnd}>
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25 sm:hidden" aria-hidden="true" />
            <div className="flex items-center gap-2">
              <div role="tablist" aria-label={t('layersTitle', 'Capes')} className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/50 border border-white/10 shadow-[inset_0_2px_8px_rgba(0,0,0,0.6)]">
                {tabs.map(({ key, id, panelId, icon: Icon, label, count }, i) => {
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
                      className={`h-11 px-2 flex items-center justify-center gap-2 max-[359px]:gap-1 rounded-xl border text-xs font-black uppercase tracking-widest max-[359px]:tracking-normal transition-colors ${FOCUS} ${
                        selected ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-transparent text-slate-400 hover:text-white hover:bg-white/[0.05]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{label}</span>
                      {count > 0 && (
                        <span aria-hidden="true" className={`shrink-0 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] leading-[18px] font-black tracking-normal text-center ${selected ? 'bg-cyan-400 text-slate-950' : 'bg-white/10 text-slate-300'}`}>
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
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

          {tab === 'weather' ? (
            <div
              id={ids.panelWeather}
              role="tabpanel"
              aria-labelledby={ids.tabWeather}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-[max(env(safe-area-inset-bottom,16px),16px)] space-y-4 [scrollbar-width:thin] [scrollbar-color:rgba(6,182,212,0.4)_transparent]"
            >
              {/* Capes que se sumen damunt del mapa */}
              <section aria-labelledby={ids.overlays}>
                <SectionTitle id={ids.overlays}>{t('layersOverlaysTitle', 'A sobre del mapa')}</SectionTitle>
                <div className="grid grid-cols-3 gap-2">{weatherItems.map(renderTile)}</div>
              </section>

              {/* Imatge de fons: una sola alhora */}
              <section>
                <SectionTitle
                  id={ids.backdrop}
                  note={
                    <span className={`text-[11px] font-semibold ${radarOnly ? 'text-amber-200' : 'text-slate-400'}`}>
                      {radarOnly ? radarOnlyLabel : t('layersOneAtATime', 'Una alhora')}
                    </span>
                  }
                >
                  {t('layersBackdropTitle', 'Imatge de fons')}
                </SectionTitle>
                <div role="radiogroup" aria-labelledby={ids.backdrop} aria-describedby={ids.backdropDesc} className="grid grid-cols-3 gap-2">
                  {backdropOptions.map(({ value, label }, i) => (
                    <PictureOption
                      key={value}
                      label={label}
                      picture={PICTURES[value]}
                      selected={backdrop === value}
                      tabbable={backdrop === value}
                      dimmed={radarOnly}
                      onSelect={() => selectBackdrop(value)}
                      onKeyDown={(e) => moveWithArrows(e, i, backdropOptions.length, (next) => selectBackdrop(backdropOptions[next].value))}
                    />
                  ))}
                </div>
                <p id={ids.backdropDesc} className="mt-2 px-0.5 text-xs leading-snug text-slate-400">
                  {radarOnly ? `${radarOnlyLabel} · ${backdropDesc}` : backdropDesc}
                </p>
              </section>

              {/* Opcions de la capa triada, sempre aquí */}
              {(isHd || overlays.isobars) && (
                <section className="rounded-2xl bg-white/[0.035] border border-white/10 p-3 space-y-3">
                  {isHd && (
                    <div className="space-y-1.5">
                      <h3 id={ids.hd} className="text-xs font-semibold text-slate-300">{t('hdSatelliteLabel', 'Satèl·lit HD')}</h3>
                      <div role="radiogroup" aria-labelledby={ids.hd} className="grid grid-cols-3 gap-1.5">
                        {HD_AGENCIES.map((agency, i) => {
                          const selected = cloudSource === agency;
                          const isHome = agency === homeHdAgency;
                          return (
                            <button
                              key={agency}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              tabIndex={selected ? 0 : -1}
                              onClick={() => { if (!selected) setCloudSource(agency); }}
                              onKeyDown={(e) => moveWithArrows(e, i, HD_AGENCIES.length, (next) => setCloudSource(HD_AGENCIES[next]))}
                              title={isHome ? t('hdCoversYou', 'Cobreix la teva zona') : undefined}
                              className={`min-h-[48px] px-1.5 py-1 flex flex-col items-center justify-center rounded-xl border leading-tight transition-colors ${FOCUS} ${
                                selected ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-50' : 'bg-black/30 border-white/10 text-slate-300 hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              <span className="flex items-center gap-1 text-[13px] font-semibold">
                                {HD_NAMES[agency]}
                                {isHome && (
                                  <>
                                    <MapPin className="w-3 h-3 text-cyan-300" aria-hidden="true" />
                                    <span className="sr-only">{`, ${t('hdCoversYou', 'Cobreix la teva zona')},`}</span>
                                  </>
                                )}
                              </span>
                              {' '}
                              <span className={`text-[11px] ${selected ? 'text-cyan-200/90' : 'text-slate-400'}`}>{hdRegions[agency]}</span>
                            </button>
                          );
                        })}
                      </div>
                      {hdModeAvailable ? (
                        <Segmented
                          label={t('hdModeLabel', 'Mode del satèl·lit HD')}
                          options={[
                            { value: false, label: t('hdModeIr', 'Infraroig') },
                            { value: true, label: t('hdModeColour', 'Color') }
                          ]}
                          value={overlays.hdColour}
                          onChange={() => toggleOverlay('hdColour')}
                        />
                      ) : (
                        <p className="px-0.5 text-xs leading-snug text-slate-400">{t('hdIrOnly', 'Himawari només té infraroig')}</p>
                      )}
                    </div>
                  )}
                  {/* Isobares: pressió a nivell del mar o isohipses de 500 hPa. */}
                  {overlays.isobars && (
                    <div className="space-y-1.5">
                      <h3 id={ids.isobars} className="text-xs font-semibold text-slate-300">{t('layerIsobarsShort', 'Isobares')}</h3>
                      <Segmented
                        label={t('isobarLevelLabel', 'Nivell de les isobares')}
                        accent="indigo"
                        options={[
                          { value: false, label: t('isobarLevelSurface', 'En superfície') },
                          { value: true, label: t('isobarLevelUpper', 'En alçada · 500 hPa') }
                        ]}
                        value={overlays.isobarsUpper}
                        onChange={() => toggleOverlay('isobarsUpper')}
                      />
                    </div>
                  )}
                </section>
              )}
            </div>
          ) : (
            <div
              id={ids.panelMap}
              role="tabpanel"
              aria-labelledby={ids.tabMap}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-[max(env(safe-area-inset-bottom,16px),16px)] space-y-4 [scrollbar-width:thin] [scrollbar-color:rgba(6,182,212,0.4)_transparent]"
            >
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
