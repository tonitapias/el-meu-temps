// src/components/radar/MapThumbs.tsx
// Les miniatures dels dos mapes, les mateixes allà on hi ha un botó que els obre: la barra de pestanyes (Radar i Vent) i
// el detall del vent («Mapa de vent»). Són fixes (sense animació) i van sobre MAP_THUMB_BG, la quadrícula de la targeta
// principal en petit. Abans eren a TabBar.tsx; el 20/12/2026 el detall del vent també les necessitava.

/** Només les línies de la quadrícula (sense color de fons): les pantalletes de les pestanyes hi posen el seu. */
export const MAP_GRID = 'bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)] bg-[size:6px_6px]';

/** La quadrícula de fons de les miniatures (el contenidor en posa la mida i les cantonades). */
export const MAP_THUMB_BG = `block shrink-0 overflow-hidden bg-[#0a1222] ${MAP_GRID}`;

/** El mapa de la miniatura del Radar: costa, una taca de pluja (verd, groc i vermell), núvols, un llamp i el lloc. */
export function RadarMapThumb() {
  return (
    <svg viewBox="0 0 60 38" aria-hidden="true" className="block h-full w-full">
      <path d="M0 27 C9 25 13 29 21 26 S35 18 42 20 S54 15 60 16" fill="none" stroke="#475569" strokeWidth="1.3" />
      <path d="M38 3 C45 1 55 4 58 9 C60 13 54 15 49 13 C45 15 39 13 38 10 C35 9 35 4 38 3 Z" fill="#e2e8f0" fillOpacity="0.24" />
      <g transform="rotate(-15 22 15)">
        <ellipse cx="22" cy="15" rx="11" ry="6" fill="#16a34a" fillOpacity="0.9" />
        <ellipse cx="24" cy="14" rx="5.5" ry="3.2" fill="#eab308" />
        <circle cx="25" cy="13.6" r="1.6" fill="#ef4444" />
      </g>
      <path d="M47 17 l-3 5 h3.5 l-2.5 5" fill="none" stroke="#fbbf24" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="31" cy="26" r="4.4" fill="none" stroke="#7dd3fc" strokeOpacity="0.6" />
      <circle cx="31" cy="26" r="2.1" fill="#7dd3fc" />
    </svg>
  );
}

/** El mapa de la miniatura del Vent: la mateixa costa i el mateix lloc, i tres línies de corrent amb els colors de
 *  l'escala del vent (utils/windField.ts), de més fluix a més fort. */
export function WindMapThumb() {
  return (
    <svg viewBox="0 0 60 38" aria-hidden="true" className="block h-full w-full">
      <path d="M0 27 C9 25 13 29 21 26 S35 18 42 20 S54 15 60 16" fill="none" stroke="#475569" strokeWidth="1.3" />
      <g fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9 C16 4 28 14 50 7" stroke="#22d3ee" />
        <path d="M46 4 l5 3 -5 3" stroke="#22d3ee" strokeWidth="1.6" />
        <path d="M6 19 C18 14 30 24 54 16" stroke="#34d399" />
        <path d="M50 13 l5 3 -5 3" stroke="#34d399" strokeWidth="1.6" />
        <path d="M2 34 C12 31 22 37 44 32" stroke="#facc15" />
      </g>
      <circle cx="31" cy="26" r="4.4" fill="none" stroke="#7dd3fc" strokeOpacity="0.6" />
      <circle cx="31" cy="26" r="2.1" fill="#7dd3fc" />
    </svg>
  );
}
