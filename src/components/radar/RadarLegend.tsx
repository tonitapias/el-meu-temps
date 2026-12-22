import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, CloudRain, Gauge, Snowflake, Thermometer, Wind, Zap } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { RAIN_OVER_TEMP_LEGEND_COLORS, TEMP_LEGEND, surfaceTempLegendGradient, type TempLevel } from '../../utils/surfaceTemperature';
import { JET_HPA, JET_LEGEND, jetLegendGradient, windLegendGradient, type WindColorMode } from '../../utils/windField';

// Temperatura: la paleta absoluta de temperatures de l'app, contínua (utils/surfaceTemperature.ts); a 850 hPa, els
// mateixos colors repartits de -20 a 30 °C, i a 500 hPa, de -45 a -5 °C.
const TEMP_GRADIENT: Record<TempLevel, string> = {
  surface: surfaceTempLegendGradient('surface'),
  mid: surfaceTempLegendGradient('mid'),
  upper: surfaceTempLegendGradient('upper')
};
// Vent propi (PROVA): la paleta de velocitats del camp de colors (utils/windField.ts), de 0 a 120 km/h.
const WIND_LEGEND_MAX = 120;
const WIND_GRADIENT = windLegendGradient(WIND_LEGEND_MAX);
const WIND_LEGEND_TICKS = [0, 20, 40, 60, 80, 100, 120] as const;
// Corrent en jet: la seva paleta (JET_STOPS), de JET_LEGEND.min a JET_LEGEND.max km/h.
const JET_GRADIENT = jetLegendGradient(JET_LEGEND.min, JET_LEGEND.max);

// Llegenda del radar en un sol botó plegable (a baix a l'esquerra): la
// precipitació (pluja o neu) i els llamps a la mateixa escala de "menys" a
// "més", i, amb l'Aire fred (Airmass) actiu, què vol dir cada color. Plegada ocupa menys que l'antiga llegenda fixa dels llamps. Comença
// sempre plegada, també a l'ordinador (decisió de l'usuari, 11-11): no es
// desa si es deixa oberta.

// Precipitació: escala 6 de RainViewer/LibreWXR (NEXRAD Level III), un color
// cada 5 dBZ de 5 a 65 (taula oficial rainviewer_api_colors_table.csv). Les
// tessel·les van sense l'opció de neu (RADAR_TILE_OPTIONS): la neu surt amb
// els mateixos colors segons la intensitat, i per això la fila diu "Pluja o
// neu". Amb la neu activada, la neu moderada tenia el blau de la pluja feble.
const RAIN_LEGEND_COLORS = [
  '#00efe7', '#009cf7', '#0000f7', '#00ff00', '#03b703', '#087305', '#ffff00',
  '#ecce00', '#fe9300', '#ff0000', '#bd0000', '#d70065', '#fe00fe'
];
// RainViewer (si LibreWXR no respon, no envia imatges o és encallat, vegeu useRadarSources) no
// fa cas de l'esquema i pinta sempre la seva paleta "Universal Blue": els
// mateixos passos de 5 a 65 dBZ de la seva taula (comprovats sobre tessel·les
// reals el 2026-11-12: la plugim beix de 10 dBZ i els blaus de 15 i 24 dBZ).
// Amb la temperatura en superfície, la pluja de LibreWXR va amb la rampa de
// sobre la temperatura (RAIN_OVER_TEMP_LEGEND_COLORS, utils/surfaceTemperature.ts).
const RAINVIEWER_LEGEND_COLORS = [
  '#928871', '#cec087', '#88ddee', '#00a3e0', '#0077aa', '#005588', '#ffee00',
  '#ffaa00', '#ff4400', '#c10000', '#ffaaff', '#ff77ff', '#ffffff'
];
// Llamps: els mateixos colors recolorats de la capa (LIGHTNING_PAINT i
// AMERICAS_LIGHTNING_PAINT a useRadarAnimation). Sense xifres: MTG compta
// llamps per píxel en 5 min i nowCOAST, la densitat en 15 min.
const LIGHTNING_GRADIENT = 'linear-gradient(90deg, rgba(255,235,90,0.45), rgba(255,200,60,0.7), rgba(253,120,40,0.95) 53%, rgb(140,0,38))';

// Airmass RGB (recepta d'EUMETSAT): no és una escala de menys a més sinó tres
// famílies de color. Mostres preses de les imatges reals (2026-11-15): aire
// fred polar blau/morat, aire sec que baixa de l'estratosfera (jet, DANA)
// vermell/taronja i aire càlid tropical verd. Els núvols alts hi surten blancs.
// El vermell és el que es busca per trobar una entrada d'aire fred en alçada:
// per això la línia de sota diu què marca.
const AIRMASS_LEGEND: { key: 'cold' | 'dry' | 'warm'; gradient: string }[] = [
  { key: 'cold', gradient: 'linear-gradient(90deg, #2f3f9f, #7b3fa3)' },
  { key: 'dry', gradient: 'linear-gradient(90deg, #a5322b, #c9772e)' },
  { key: 'warm', gradient: 'linear-gradient(90deg, #2f7d32, #6f8f2a)' }
];
const AIRMASS_GRADIENT = 'linear-gradient(90deg, #2f3f9f, #7b3fa3 33%, #a5322b 34%, #c9772e 66%, #2f7d32 67%, #6f8f2a)';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/80';

function Steps({ colors, className }: { colors: string[]; className: string }) {
  return (
    <span aria-hidden="true" className={`flex h-1.5 rounded-sm overflow-hidden ${className}`}>
      {colors.map((c, i) => (
        <span key={i} className="flex-1" style={{ background: c }} />
      ))}
    </span>
  );
}

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <>
      <span className="flex items-center gap-1 whitespace-nowrap">{icon}{label}</span>
      {children}
    </>
  );
}

interface RadarLegendProps {
  showPrecip: boolean;
  showLightning: boolean;
  /** Paleta de la font de radar que dibuixa el mapa. */
  palette?: 'nexrad' | 'rainviewer' | 'overTemperature';
  /** Aire fred en alçada (Airmass) actiu. */
  showAirmass?: boolean;
  /** Hora de la imatge d'Airmass que es veu (el mosaic global surt cada 3 h). */
  airmassTime?: string | null;
  /** Masses d'aire en superfície (temperatura a 2 m) actives. */
  showSurfaceTemp?: boolean;
  /** Model i hora de la temperatura que es veu; null mentre carrega. */
  surfaceTempModel?: string | null;
  surfaceTempTime?: string | null;
  surfaceTempState?: 'off' | 'loading' | 'ready' | 'error';
  /** Llegint una zona o una hora nova (ja amb el retard): «carregant…» en lloc del model i l'hora, que encara no es
   *  veuen al mapa (el de la temperatura és el que vindrà; el del vent, el de la capa d'abans). */
  surfaceTempLoading?: boolean;
  /** Nivell de la temperatura: a 2 m, a 850 hPa o a 500 hPa. */
  surfaceTempLevel?: TempLevel;
  /** Isobares actives: interval al zoom actual, hora del model que es veu (null mentre carrega) i estat. */
  showIsobars?: boolean;
  isobarStep?: number;
  isobarTime?: string | null;
  isobarState?: 'off' | 'loading' | 'ready' | 'error';
  /** Les línies que es veuen són les isohipses de 500 hPa (en dam), no les isobares. */
  isobarUpper?: boolean;
  /** Vent propi actiu: model i hora que es veuen (null mentre carrega) i estat. */
  showWind?: boolean;
  windModel?: string | null;
  windTime?: string | null;
  windState?: 'off' | 'loading' | 'ready' | 'error';
  windLoading?: boolean;
  /** Els colors són les ratxes, no el vent mitjà. */
  /** Què es veu al mapa de vent: el vent, les ratxes o el jet. */
  windMode?: WindColorMode;
}

// Què vol dir cada isoterma de 850 hPa (utils/isotherms.ts), de la més freda a la més calenta.
const ISOTHERM_LEGEND = [
  { c: -5, key: 'legendIsothermLowSnow', fallback: 'neu a cotes baixes' },
  { c: 0, key: 'legendIsothermSnow', fallback: 'neu cap als 1.000–1.300 m' },
  { c: 20, key: 'legendIsothermHeat', fallback: 'calor forta' }
] as const;

// Mostra de les isotermes de 850 hPa: a ratlles blanques damunt d'un vorell fosc, com al mapa (utils/isotherms.ts).
function IsothermSample() {
  return (
    <svg aria-hidden="true" width="32" height="10" viewBox="0 0 32 10" className="shrink-0">
      <path d="M1 6 C 9 2, 17 9, 31 4" fill="none" stroke="rgba(15,23,42,0.5)" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M1 6 C 9 2, 17 9, 31 4" fill="none" stroke="rgba(255,255,255,0.95)" strokeWidth="1.6" strokeDasharray="4 2.5" />
    </svg>
  );
}

// Mostra de les isobares: una línia fina i una de gruixuda (cada 20 hPa), amb el vorell fosc de la capa.
function IsobarSample() {
  return (
    <svg aria-hidden="true" width="32" height="10" viewBox="0 0 32 10" className="shrink-0">
      <path d="M1 3.5 C 9 0.5, 17 6.5, 31 2.5" fill="none" stroke="rgba(15,23,42,0.6)" strokeWidth="3" strokeLinecap="round" />
      <path d="M1 3.5 C 9 0.5, 17 6.5, 31 2.5" fill="none" stroke="rgba(255,255,255,0.92)" strokeWidth="1" strokeLinecap="round" />
      <path d="M1 8 C 9 5, 17 11, 31 7" fill="none" stroke="rgba(15,23,42,0.6)" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M1 8 C 9 5, 17 11, 31 7" fill="none" stroke="rgba(255,255,255,0.92)" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export function RadarLegend({
  showPrecip, showLightning, palette = 'nexrad', showAirmass = false, airmassTime = null,
  showSurfaceTemp = false, surfaceTempModel = null, surfaceTempTime = null, surfaceTempState = 'off', surfaceTempLoading = false,
  surfaceTempLevel = 'surface',
  showIsobars = false, isobarStep = 4, isobarTime = null, isobarState = 'off', isobarUpper = false,
  showWind = false, windModel = null, windTime = null, windState = 'off', windLoading = false, windMode = 'wind'
}: RadarLegendProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const cardId = useId();

  if (!showPrecip && !showLightning && !showAirmass && !showSurfaceTemp && !showIsobars && !showWind) return null;
  const showScale = showPrecip || showLightning;
  const rainColors = palette === 'rainviewer' ? RAINVIEWER_LEGEND_COLORS
    : palette === 'overTemperature' ? RAIN_OVER_TEMP_LEGEND_COLORS : RAIN_LEGEND_COLORS;

  const tempGradient = TEMP_GRADIENT[surfaceTempLevel];
  const tempTicks = TEMP_LEGEND[surfaceTempLevel].ticks;

  const toggle = () => setOpen((o) => !o);

  if (!open) {
    return (
      <button
        type="button"
        onClick={toggle}
        aria-expanded={false}
        className={`pointer-events-auto flex items-center gap-1.5 min-h-[28px] px-2 py-1 rounded-lg bg-black/55 border border-white/15 text-[10px] font-mono leading-none text-slate-300 hover:text-white hover:border-white/30 transition-colors ${FOCUS}`}
      >
        {showPrecip
          ? <Steps colors={rainColors.slice(1, 10)} className="w-8" />
          : showLightning || showSurfaceTemp || showAirmass || showWind
            ? <span aria-hidden="true" className="w-8 h-1.5 rounded-sm" style={{ background: showLightning ? LIGHTNING_GRADIENT : showWind ? (windMode === 'jet' ? JET_GRADIENT : WIND_GRADIENT) : showSurfaceTemp ? tempGradient : AIRMASS_GRADIENT }} />
            : <IsobarSample />}
        {t('legendTitle', 'Llegenda')}
        <ChevronUp className="w-3 h-3" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div
      id={cardId}
      data-testid="radar-legend"
      className="pointer-events-auto rounded-lg bg-black/60 border border-white/15 px-2 pt-1 pb-1.5 text-[10px] font-mono leading-none text-slate-300 duration-150"
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={true}
        aria-controls={cardId}
        className={`w-full min-h-[24px] flex items-center justify-between gap-3 text-slate-200 hover:text-white rounded ${FOCUS}`}
      >
        {t('legendTitle', 'Llegenda')}
        <ChevronDown className="w-3 h-3" aria-hidden="true" />
      </button>
      {showScale && (
        <div className="grid grid-cols-[auto_auto] items-center gap-x-2 gap-y-1.5">
          {showPrecip && (
            <Row icon={<CloudRain className="w-3 h-3 text-cyan-300 shrink-0" aria-hidden="true" />} label={t('legendRain', 'Pluja o neu')}>
              <Steps colors={rainColors} className="w-[130px]" />
            </Row>
          )}
          {showLightning && (
            <Row icon={<Zap className="w-3 h-3 text-amber-300 shrink-0" aria-hidden="true" />} label={t('lightningLegend', 'Llamps')}>
              <span aria-hidden="true" className="w-[130px] h-1.5 rounded-sm" style={{ background: LIGHTNING_GRADIENT }} />
            </Row>
          )}
          <span />
          <span className="flex justify-between w-[130px] text-slate-400">
            <span>{t('legendLess', 'menys')}</span>
            <span>{t('legendMore', 'més')}</span>
          </span>
        </div>
      )}
      {showAirmass && (
        <div data-testid="airmass-legend" className={showScale ? 'mt-2 pt-1.5 border-t border-white/10' : ''}>
          <span className="flex items-center gap-1 whitespace-nowrap text-slate-200">
            <Snowflake className="w-3 h-3 text-violet-300 shrink-0" aria-hidden="true" />
            {t('legendAirmass', "Masses d'aire")}
            {airmassTime && <span className="text-slate-400">· {t('legendAirmassTime', { time: airmassTime, defaultValue: 'imatge de les {{time}}' })}</span>}
          </span>
          <ul className="mt-1.5 space-y-1">
            {AIRMASS_LEGEND.map(({ key, gradient }) => (
              <li key={key} className="flex items-center gap-1.5 whitespace-nowrap">
                <span aria-hidden="true" className="w-6 h-1.5 rounded-sm shrink-0" style={{ background: gradient }} />
                {key === 'cold' ? t('legendAirmassCold', 'Aire fred')
                  : key === 'dry' ? t('legendAirmassDry', "Aire sec d'alçada")
                    : t('legendAirmassWarm', 'Aire càlid')}
              </li>
            ))}
          </ul>
          {/* Per a què serveix el vermell: l'aire sec que baixa de l'estratosfera
              ressegueix el jet i omple el centre de les DANA. */}
          <p className="mt-1.5 max-w-[14rem] whitespace-normal leading-snug text-slate-400">
            {t('legendAirmassHint', 'El vermell marca el corrent en jet i el nucli de les DANA')}
          </p>
        </div>
      )}
      {showSurfaceTemp && (
        <div data-testid="surface-temp-legend" className={showScale ? 'mt-2 pt-1.5 border-t border-white/10' : ''}>
          <span className="flex items-center gap-1 whitespace-nowrap text-slate-200">
            <Thermometer className="w-3 h-3 text-amber-300 shrink-0" aria-hidden="true" />
            {{
              surface: t('legendSurfaceTemp', 'Temperatura a 2 m'),
              mid: t('legendMidTemp', 'Temperatura a 850 hPa'),
              upper: t('legendUpperTemp', 'Temperatura a 500 hPa')
            }[surfaceTempLevel]}
            {surfaceTempState === 'error'
              ? <span className="text-slate-400">· {t('legendSurfaceTempError', 'no disponible')}</span>
              : surfaceTempModel && surfaceTempTime && !surfaceTempLoading
                ? <span className="text-slate-400">· {surfaceTempModel} · {surfaceTempTime}</span>
                : <span className="text-slate-400">· {t('legendSurfaceTempLoading', 'carregant…')}</span>}
          </span>
          <span aria-hidden="true" className="mt-1.5 block w-[150px] h-1.5 rounded-sm" style={{ background: tempGradient }} />
          <span aria-hidden="true" className="mt-1 flex justify-between w-[150px] text-slate-400">
            {tempTicks.map((c) => <span key={c}>{c}</span>)}
          </span>
          {/* A 850 hPa, què diu cada isoterma del mapa (la neu i la calor). En °C, com l'escala. */}
          {surfaceTempLevel === 'mid' && (
            <div data-testid="isotherms-legend" className="mt-1.5 text-slate-400">
              <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-300">
                <IsothermSample />
                {t('legendIsotherms', 'Isotermes')}
              </span>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 max-w-[14rem] leading-snug">
                {ISOTHERM_LEGEND.map(({ c, key, fallback }) => (
                  <div key={c} className="contents">
                    <dt className="text-right text-slate-200 whitespace-nowrap">{c} °C</dt>
                    <dd className="whitespace-normal">{t(key, fallback)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {/* A 2 m, és el model sense les correccions de la pestanya Ara: un poble pot no coincidir exactament amb el que
              diu la previsió. A 850 hPa, on no val: damunt de les serralades, el nivell és sota terra. A 500 hPa, què s'hi
              busca: el nucli fred d'un embossament (o d'una DANA). */}
          <p className="mt-1.5 max-w-[14rem] whitespace-normal leading-snug text-slate-400">
            {{
              surface: t('legendSurfaceTempHint', 'Previsió del model per a aquesta hora, no una mesura'),
              mid: t('legendMidTempHint', 'Damunt de les serralades altes, el 850 hPa queda sota terra i el valor hi és extrapolat'),
              upper: t('legendUpperTempHint', "Un nucli tancat de blau o lila és un embossament d'aire fred")
            }[surfaceTempLevel]}
          </p>
          <p className="mt-1 max-w-[14rem] whitespace-normal leading-snug text-slate-300">{t('probeHint', 'Toca el mapa per veure el valor d\'un punt')}</p>
        </div>
      )}
      {showIsobars && (
        <div data-testid="isobars-legend" className={showScale || showAirmass || showSurfaceTemp ? 'mt-2 pt-1.5 border-t border-white/10' : ''}>
          <span className="flex items-center gap-1 whitespace-nowrap text-slate-200">
            <Gauge className="w-3 h-3 text-indigo-300 shrink-0" aria-hidden="true" />
            {isobarUpper ? t('legendIsohypses', 'Isohipses 500 hPa') : t('legendIsobars', 'Isobares')}
            {isobarState === 'error'
              ? <span className="text-slate-400">· {t('legendIsobarsError', 'no disponibles')}</span>
              : isobarTime
                ? <span className="text-slate-400">· ECMWF · {isobarTime}</span>
                : <span className="text-slate-400">· {t('legendSurfaceTempLoading', 'carregant…')}</span>}
          </span>
          <span className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap text-slate-400">
            <IsobarSample />
            {isobarUpper
              ? t('legendIsohypsesStep', { step: isobarStep, defaultValue: 'cada {{step}} dam · la gruixuda, cada 20' })
              : t('legendIsobarsStep', { step: isobarStep, defaultValue: 'cada {{step}} hPa · la gruixuda, cada 20' })}
          </span>
          {/* Centres: els mateixos colors que les lletres del mapa fosc (ISOBAR_COLORS a utils/isobars.ts). */}
          <span className="mt-1.5 flex items-center gap-1 whitespace-nowrap text-slate-400">
            <b className="text-[12px] font-bold text-sky-300">{t('isobarHighLetter', 'A')}</b> {t('legendIsobarsHigh', 'alta')}
            <span aria-hidden="true">·</span>
            <b className="text-[12px] font-bold text-rose-400">{t('isobarLowLetter', 'B')}</b> {t('legendIsobarsLow', 'baixa')}
            <span aria-hidden="true">·</span>
            {isobarUpper ? t('legendIsohypsesCentre', 'alçada al centre') : t('legendIsobarsCentre', 'pressió al centre')}
          </span>
        </div>
      )}
      {showWind && (
        <div data-testid="wind-legend" className={showScale || showAirmass || showSurfaceTemp || showIsobars ? 'mt-2 pt-1.5 border-t border-white/10' : ''}>
          <span className="flex items-center gap-1 whitespace-nowrap text-slate-200">
            <Wind className="w-3 h-3 text-emerald-300 shrink-0" aria-hidden="true" />
            {windMode === 'jet'
              ? t('legendJet', { hpa: JET_HPA, defaultValue: 'Corrent en jet a {{hpa}} hPa' })
              : windMode === 'gusts' ? t('legendGusts', 'Ratxes a 10 m') : t('legendWind', 'Vent a 10 m')}
            {windState === 'error'
              ? <span className="text-slate-400">· {t('legendSurfaceTempError', 'no disponible')}</span>
              : windModel && windTime && !windLoading
                ? <span className="text-slate-400">· {windModel} · {windTime}</span>
                : <span className="text-slate-400">· {t('legendSurfaceTempLoading', 'carregant…')}</span>}
          </span>
          <span aria-hidden="true" className="mt-1.5 block w-[150px] h-1.5 rounded-sm" style={{ background: windMode === 'jet' ? JET_GRADIENT : WIND_GRADIENT }} />
          <span aria-hidden="true" className="mt-1 flex justify-between w-[150px] text-slate-400">
            {(windMode === 'jet' ? JET_LEGEND.ticks : WIND_LEGEND_TICKS).map((k) => <span key={k}>{k}</span>)}
          </span>
          <span className="mt-0.5 block w-[150px] text-right text-slate-500">km/h</span>
          {windMode === 'jet' && (
            <p className="mt-1 max-w-[14rem] whitespace-normal leading-snug text-slate-300">
              {t('legendJetHint', "Per sota de 100 km/h no hi ha jet. On fa una corba cap a l'equador hi ha un tàlveg, i on es trenca s'hi pot despenjar una DANA")}
            </p>
          )}
          <p className="mt-1 max-w-[14rem] whitespace-normal leading-snug text-slate-300">{t('probeHint', 'Toca el mapa per veure el valor d\'un punt')}</p>
        </div>
      )}
    </div>
  );
}
