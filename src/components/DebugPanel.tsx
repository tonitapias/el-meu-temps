// src/components/DebugPanel.tsx
// Panell de depuració (5 tocs seguits a la versió del peu). Serveix per detectar errors de l'app: d'on surt cada tram de
// la previsió, si algun model ha arribat buit, per quina adreça van els workers, qui ha escrit el text de la IA, si hi ha
// una versió nova en espera i què ha fallat (còpia local del que va a Sentry, utils/debugLog.ts).
// Les etiquetes són codis tècnics en anglès, com sempre: és una eina interna i no es tradueix.
import React, { useState, useEffect, useRef, useMemo, useSyncExternalStore } from 'react';
import { Move } from 'lucide-react';
import type { ExtendedWeatherData, LocationMeta } from '../types/weatherLogicTypes';
import { buildForecastProvenance, type ProvenanceSegment } from '../utils/forecastProvenance';
import { buildForecastHealth, type ModelHealth } from '../utils/forecastHealth';
import { AIFS_BLEND_MAX_WEIGHT } from '../utils/aifsTemperatureBlend';
import { clearIncidents, getIncidents, subscribeIncidents, type DebugIncident } from '../utils/debugLog';
import { APP_VERSION } from '../utils/appVersion';
import { probeBestMatch } from '../services/bestMatchProbe';
import { cacheService } from '../services/cacheService';
import { currentWorkerBase, onWorkerBaseChange } from '../services/workerBase';
import { onSatProxyBaseChange, satProxyBase } from '../services/satProxyBase';
import { useAiAnalysis } from '../context/AppContext';

interface DebugPanelProps {
    weatherData: ExtendedWeatherData | null;
    /** Model regional que toca al lloc per la seva zona (flags.activeRegionalModel), en tingui dades o no. */
    selectedRegionalModel: string | null;
    error: string | null;
    unit: string;
    lang: string;
    /** Ha arribat la qualitat de l'aire. */
    aqiAvailable: boolean;
}

type Tone = 'ok' | 'dim' | 'warn' | 'bad';
const TONE_CLASS: Record<Tone, string> = {
    ok: 'text-white',
    dim: 'text-green-500/70',
    warn: 'text-amber-300',
    bad: 'text-red-400'
};

const Row: React.FC<{ label: string; value: React.ReactNode; tone?: Tone }> = ({ label, value, tone = 'ok' }) => (
    <div className="flex justify-between gap-2">
        <span className="shrink-0">{label}</span>
        <span className={`text-right ${TONE_CLASS[tone]}`}>{value}</span>
    </div>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
    <div className="space-y-0.5">
        <div className="text-green-500/60 border-b border-green-500/20 pb-0.5 mb-1">{title}</div>
        {children}
    </div>
);

/** "2026-12-09T10:00" → "09/12 10h" */
const shortHour = (time: string): string => `${time.slice(8, 10)}/${time.slice(5, 7)} ${time.slice(11, 13)}h`;

const segmentRange = (segment: ProvenanceSegment, first: boolean): string => {
    const from = first ? 'now' : shortHour(segment.from);
    return segment.hours === 1 && !first ? from : `${from}–${shortHour(segment.to)}`;
};

const minutesText = (min: number): string => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

const clockText = (ms: number): string => {
    const d = new Date(ms);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
};

const healthValue = (m: ModelHealth): { text: string; tone: Tone } =>
    m.status === 'empty' ? { text: '0 h · EMPTY', tone: 'bad' }
        : m.status === 'short' ? { text: `${m.hours} h · SHORT`, tone: 'warn' }
        : { text: `${m.hours} h`, tone: 'ok' };

/** Adreça d'un worker: la principal o la de reserva de workers.dev (bloquejos de LaLiga, vegeu workerBase.ts). */
const hostValue = (base: string): { text: string; tone: Tone } => {
    let host = base;
    try { host = new URL(base).host; } catch { /* es mostra tal qual */ }
    return host.endsWith('workers.dev') ? { text: `FALLBACK ${host}`, tone: 'warn' } : { text: host, tone: 'ok' };
};

const subscribeApiBase = (onChange: () => void) => onWorkerBaseChange(() => onChange());
const subscribeSatBase = (onChange: () => void) => onSatProxyBaseChange(() => onChange());
const subscribeOnline = (onChange: () => void) => {
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    return () => {
        window.removeEventListener('online', onChange);
        window.removeEventListener('offline', onChange);
    };
};
const getOnline = () => navigator.onLine;

type SwState = 'checking' | 'n/a' | 'none' | 'active' | 'installing' | 'update waiting' | 'error';
const SW_TONE: Record<SwState, Tone> = {
    checking: 'dim', 'n/a': 'dim', none: 'dim', active: 'ok', installing: 'warn', 'update waiting': 'warn', error: 'bad'
};

interface ProbeResult { key: string; sets: Map<string, string[]> | null }
interface CacheInfo { key: string; ageMin: number | null }

const DebugPanel: React.FC<DebugPanelProps> = ({ weatherData, selectedRegionalModel, error, unit, lang, aqiAvailable }) => {
    // Estat per la posició (inicialment fixat a dalt a l'esquerra)
    const [position, setPosition] = useState({ x: 20, y: 100 });
    const [isDragging, setIsDragging] = useState(false);
    const dragStartPos = useRef({ x: 0, y: 0 });
    const bodyRef = useRef<HTMLDivElement>(null);

    // S'arrossega per la capçalera; el contingut es desplaça (al mòbil no hi cap sencer).
    const handleMouseDown = (e: React.MouseEvent) => {
        setIsDragging(true);
        dragStartPos.current = {
            x: e.clientX - position.x,
            y: e.clientY - position.y
        };
    };

    const handleTouchStart = (e: React.TouchEvent) => {
        setIsDragging(true);
        const touch = e.touches[0];
        dragStartPos.current = {
            x: touch.clientX - position.x,
            y: touch.clientY - position.y
        };
    };

    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isDragging) return;
            e.preventDefault(); // Evita seleccionar text mentre arrossegues
            setPosition({
                x: e.clientX - dragStartPos.current.x,
                y: e.clientY - dragStartPos.current.y
            });
        };

        const handleTouchMove = (e: TouchEvent) => {
            if (!isDragging) return;
            const touch = e.touches[0];
            setPosition({
                x: touch.clientX - dragStartPos.current.x,
                y: touch.clientY - dragStartPos.current.y
            });
        };

        const handleStopDrag = () => setIsDragging(false);

        if (isDragging) {
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleStopDrag);
            window.addEventListener('touchmove', handleTouchMove, { passive: false });
            window.addEventListener('touchend', handleStopDrag);
        }

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleStopDrag);
            window.removeEventListener('touchmove', handleTouchMove);
            window.removeEventListener('touchend', handleStopDrag);
        };
    }, [isDragging]);

    // Rellotge del panell: l'edat de la previsió i de la cache es calcula amb ell, no amb Date.now() en pintar.
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 30000);
        return () => window.clearInterval(id);
    }, []);

    // Forcem el tipatge de location per corregir la pèrdua d'inferència (Risc Zero)
    const loc = weatherData?.location as LocationMeta | undefined;

    // Emmotllament controlat per accedir a l'API no estàndard de Chrome V8
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const memory = (performance as any).memory;

    const lat = typeof loc?.latitude === 'number' ? loc.latitude : null;
    const lon = typeof loc?.longitude === 'number' ? loc.longitude : null;
    const placeKey = lat !== null && lon !== null ? `${lat},${lon}` : null;

    // --- PREVISIÓ: de quin model surt cada hora (utils/forecastProvenance.ts) ---
    // Amb les dades de l'app es reconeixen ICON, ECMWF i GFS; si en queda alguna hora sense identificar (Météo-France a
    // Roses, Met Office a Londres...), es pregunta a Open-Meteo un cop per lloc mentre el panell és obert.
    const baseProvenance = useMemo(
        () => buildForecastProvenance(weatherData, selectedRegionalModel),
        [weatherData, selectedRegionalModel]
    );
    const needsProbe = baseProvenance.needsProbe;
    const [probe, setProbe] = useState<ProbeResult | null>(null);
    useEffect(() => {
        if (!needsProbe || lat === null || lon === null || placeKey === null) return;
        let cancelled = false;
        probeBestMatch(lat, lon).then(
            (sets) => { if (!cancelled) setProbe({ key: placeKey, sets }); },
            () => { if (!cancelled) setProbe({ key: placeKey, sets: null }); }
        );
        return () => { cancelled = true; };
    }, [needsProbe, lat, lon, placeKey]);
    const probeForPlace = probe?.key === placeKey ? probe : null;
    const provenance = useMemo(
        () => (probeForPlace?.sets ? buildForecastProvenance(weatherData, selectedRegionalModel, probeForPlace.sets) : baseProvenance),
        [probeForPlace, weatherData, selectedRegionalModel, baseProvenance]
    );
    const probing = needsProbe && !probeForPlace;
    const probeFailed = needsProbe && probeForPlace !== null && probeForPlace.sets === null;

    const hdText = provenance.hdActive
        ? String(weatherData?.current?.source)
        : provenance.selectedHd ? `${provenance.selectedHd} · NO DATA` : '—';

    // --- DADES: hores de cada model i edat del bloc d'"ara" (utils/forecastHealth.ts) ---
    const health = useMemo(
        () => buildForecastHealth(weatherData, selectedRegionalModel, now),
        [weatherData, selectedRegionalModel, now]
    );
    const currentAge = health?.currentAgeMin ?? null;
    const currentAgeTone: Tone = currentAge === null ? 'dim' : currentAge < -15 || currentAge > 180 ? 'bad' : currentAge > 60 ? 'warn' : 'ok';

    // Edat de la previsió desada (la cache és a IndexedDB: vegeu services/cacheService.ts). Es torna a llegir cada minut.
    const cacheKey = lat !== null && lon !== null ? cacheService.generateWeatherKey(lat, lon, unit, lang) : null;
    const snapshotSavedAt = weatherData?.offlineSnapshot?.savedAt ?? null;
    const [cacheInfo, setCacheInfo] = useState<CacheInfo | null>(null);
    useEffect(() => {
        if (!cacheKey) return;
        let cancelled = false;
        const read = () => {
            cacheService.getEntry(cacheKey).then((entry) => {
                if (cancelled) return;
                const savedAt = snapshotSavedAt ?? entry?.savedAt ?? null;
                setCacheInfo({ key: cacheKey, ageMin: savedAt === null ? null : Math.max(0, Math.round((Date.now() - savedAt) / 60000)) });
            });
        };
        read();
        const id = window.setInterval(read, 60000);
        return () => { cancelled = true; window.clearInterval(id); };
    }, [cacheKey, snapshotSavedAt, weatherData]);
    const cacheAge = cacheInfo?.key === cacheKey ? cacheInfo.ageMin : null;

    // --- CONNEXIONS ---
    const online = useSyncExternalStore(subscribeOnline, getOnline);
    const api = hostValue(useSyncExternalStore(subscribeApiBase, currentWorkerBase));
    const sat = hostValue(useSyncExternalStore(subscribeSatBase, satProxyBase));
    const aiAnalysis = useAiAnalysis();
    const ai: { text: string; tone: Tone } = !weatherData ? { text: '—', tone: 'dim' }
        : !aiAnalysis ? { text: 'waiting…', tone: 'dim' }
        : aiAnalysis.engine === 'gemini' ? { text: 'Gemini', tone: 'ok' }
        : aiAnalysis.engine === 'groq' ? { text: 'Groq (Gemini failed)', tone: 'warn' }
        : aiAnalysis.engine === 'emergency' ? { text: 'EMERGENCY SHIELD', tone: 'bad' }
        : aiAnalysis.engine === 'unknown' ? { text: 'unknown engine', tone: 'warn' }
        // Sense motor: el resum local, perquè la IA no ha respost (o ha tardat més de 10 s).
        : { text: 'LOCAL SUMMARY', tone: 'warn' };

    const [sw, setSw] = useState<SwState>(() => ('serviceWorker' in navigator ? 'checking' : 'n/a'));
    useEffect(() => {
        if (!('serviceWorker' in navigator)) return;
        let cancelled = false;
        const read = () => {
            navigator.serviceWorker.getRegistration().then(
                (reg) => {
                    if (cancelled) return;
                    // Una versió en espera vol dir que el codi que corre és més vell que el que ja s'ha baixat.
                    setSw(!reg ? 'none' : reg.waiting ? 'update waiting' : reg.installing ? 'installing' : reg.active ? 'active' : 'none');
                },
                () => { if (!cancelled) setSw('error'); }
            );
        };
        read();
        const id = window.setInterval(read, 15000);
        return () => { cancelled = true; window.clearInterval(id); };
    }, []);

    // --- INCIDÈNCIES (utils/debugLog.ts) ---
    const incidents = useSyncExternalStore(subscribeIncidents, getIncidents);

    const [copied, setCopied] = useState(false);
    const copy = () => {
        const text = bodyRef.current?.innerText;
        if (!text || !navigator.clipboard) return;
        navigator.clipboard.writeText(`MeteoToni AI v${APP_VERSION} · ${new Date().toISOString()}\n${text}`).then(
            () => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); },
            () => { /* sense permís: no passa res */ }
        );
    };

    return (
        <div
            style={{ left: `${position.x}px`, top: `${position.y}px`, maxHeight: `calc(100% - ${Math.max(0, position.y) + 12}px)` }}
            className={`fixed flex flex-col p-3 bg-black/90 border ${isDragging ? 'border-green-400' : 'border-green-500/30'} text-green-400 font-mono text-[10px] rounded-lg shadow-2xl z-[9999] w-[290px] max-w-[calc(100%-16px)] backdrop-blur-md duration-200`}
            data-testid="debug-panel"
        >
            <h4
                className={`font-bold border-b border-green-500/30 mb-2 pb-1 flex justify-between items-center select-none touch-none ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                onMouseDown={handleMouseDown}
                onTouchStart={handleTouchStart}
            >
                <span className="flex items-center gap-2">
                    <Move className="w-3 h-3" /> DIAGNOSTICS
                </span>
                <span className={`w-2 h-2 rounded-full ${isDragging ? 'bg-green-400 shadow-[0_0_10px_#4ade80]' : incidents.some((i) => i.level === 'error') ? 'bg-red-500' : incidents.length > 0 ? 'bg-amber-400' : 'bg-green-600'} transition-all`}></span>
            </h4>

            <div ref={bodyRef} className="space-y-2.5 opacity-90 overflow-y-auto overscroll-contain min-h-0 pr-1">
                <Section title="PLACE">
                    <Row label="LAT:" value={lat?.toFixed(6) ?? 'N/A'} />
                    <Row label="LON:" value={lon?.toFixed(6) ?? 'N/A'} />
                </Section>

                <Section title="FORECAST">
                    <Row label="HD:" value={hdText} tone={provenance.hdActive || !provenance.selectedHd ? 'ok' : 'bad'} />
                    <div data-testid="debug-provenance">
                        {provenance.segments.map((segment, i) => (
                            <div key={segment.from} className="flex justify-between gap-2 pl-2">
                                <span className="text-green-500/70 whitespace-nowrap">{segmentRange(segment, i === 0)}</span>
                                <span className={`text-right ${segment.kind === 'hd' || segment.kind === 'global' ? 'text-white' : segment.kind === 'unknown' ? 'text-amber-300' : 'text-green-500/70'}`}>
                                    {segment.kind === 'transition' ? 'transition'
                                        : segment.kind === 'unknown' ? (probing ? '…' : probeFailed ? 'UNKNOWN (probe failed)' : 'UNKNOWN')
                                        : segment.name}
                                </span>
                            </div>
                        ))}
                        {provenance.segments.length === 0 && <div className="pl-2 text-white">N/A</div>}
                    </div>
                    {provenance.aifsBlend && (
                        <Row label="T DAY 4+:" value={`+ AIFS ≤${Math.round(AIFS_BLEND_MAX_WEIGHT * 100)} %`} />
                    )}
                </Section>

                <Section title="DATA (hours from now)">
                    <div data-testid="debug-health">
                        {health?.models.map((m) => {
                            const v = healthValue(m);
                            return <Row key={m.key} label={`${m.label}:`} value={v.text} tone={v.tone} />;
                        }) ?? <Row label="—" value="N/A" tone="dim" />}
                    </div>
                    <Row label="NOW BLOCK:" value={currentAge === null ? 'N/A' : `${minutesText(Math.abs(currentAge))} ${currentAge < 0 ? 'ahead' : 'old'}`} tone={currentAgeTone} />
                    <Row
                        label="CACHE:"
                        value={snapshotSavedAt !== null ? `OFFLINE COPY · ${cacheAge !== null ? minutesText(cacheAge) : '?'}` : cacheAge !== null ? `saved ${minutesText(cacheAge)} ago` : 'none'}
                        tone={snapshotSavedAt !== null ? 'warn' : 'ok'}
                    />
                    <Row label="AQI:" value={aqiAvailable ? 'OK' : 'none'} tone={aqiAvailable || !weatherData ? 'ok' : 'warn'} />
                    <Row label="LOAD ERROR:" value={error ? `YES (${error})` : 'NO'} tone={error ? 'bad' : 'ok'} />
                </Section>

                <Section title="LINKS">
                    <Row label="NET:" value={online ? 'online' : 'OFFLINE'} tone={online ? 'ok' : 'bad'} />
                    <Row label="API:" value={api.text} tone={api.tone} />
                    <Row label="SAT:" value={sat.text} tone={sat.tone} />
                    <Row label="AI:" value={ai.text} tone={ai.tone} />
                    <Row label="APP:" value={`v${APP_VERSION}${import.meta.env.DEV ? ' · dev' : ''}`} />
                    <Row label="SW:" value={sw} tone={SW_TONE[sw]} />
                    <Row label="MEM:" value={memory ? (memory.usedJSHeapSize / 1024 / 1024).toFixed(1) + ' MB' : 'N/A'} />
                </Section>

                <Section title={`INCIDENTS (${incidents.length})`}>
                    <div data-testid="debug-incidents" className="space-y-1">
                        {incidents.length === 0 && <div className="text-green-500/70">none since the app opened</div>}
                        {incidents.map((incident: DebugIncident) => (
                            <div key={`${incident.at}-${incident.source}-${incident.message}`} className="leading-snug">
                                <span className="text-green-500/70">{clockText(incident.at)}</span>{' '}
                                <span className={incident.level === 'error' ? 'text-red-400' : 'text-amber-300'}>{incident.source}</span>
                                {incident.count > 1 && <span className="text-green-500/70"> ×{incident.count}</span>}
                                <div className="text-white break-words">{incident.message}</div>
                            </div>
                        ))}
                    </div>
                </Section>
            </div>

            <div className="mt-2 pt-1 border-t border-green-500/20 flex justify-between items-center gap-2">
                <span className="text-green-500/50 italic select-none">{isDragging ? 'Deixa anar per fixar' : 'Arrossega per la capçalera'}</span>
                <span className="flex gap-1.5">
                    {incidents.length > 0 && (
                        <button type="button" onClick={clearIncidents} className="px-1.5 py-0.5 border border-green-500/40 rounded hover:bg-green-500/10">CLEAR</button>
                    )}
                    <button type="button" onClick={copy} className="px-1.5 py-0.5 border border-green-500/40 rounded hover:bg-green-500/10">{copied ? 'COPIED' : 'COPY'}</button>
                </span>
            </div>
        </div>
    );
};

export default DebugPanel;
