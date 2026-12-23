// src/components/radar/MapSpanToggle.tsx
// Quines hores es miren al radar. Sempre s'obre amb les de les seves imatges (el que ha passat i la projecció, amb la pluja a
// sobre). Amb la temperatura de fons, «Radar · 6 dies»: la previsió, amb la barra de la temperatura i sense la pluja. Amb un
// satèl·lit («Núvols HD» o «Masses d'aire»), «2 h · 24 h»: les imatges de les últimes 24 hores, també sense la pluja.
import { useTranslation } from '../../i18n';
import { MapModeToggle } from './MapModeToggle';

/** Les hores del radar, la previsió de la temperatura a 6 dies o les últimes 24 h del satèl·lit. */
export type MapSpan = 'radar' | 'forecast' | 'history';

interface MapSpanToggleProps {
  span: MapSpan;
  /** Què més es pot mirar amb el fons triat: la previsió o les últimes 24 h. */
  other: Exclude<MapSpan, 'radar'>;
  onChange: (span: MapSpan) => void;
}

export function MapSpanToggle({ span, other, onChange }: MapSpanToggleProps) {
  const { t } = useTranslation();
  return (
    <MapModeToggle<MapSpan>
      options={other === 'forecast'
        ? [{ value: 'radar', label: t('btnRadar', 'Radar') }, { value: 'forecast', label: t('mapSpanForecast', '6 dies') }]
        : [{ value: 'radar', label: t('mapSpanRecent', '2 h') }, { value: 'history', label: t('mapSpanHistory', '24 h') }]}
      value={span}
      onChange={onChange}
      label={t('mapSpanLabel', 'Hores que es veuen')}
      accent="cyan"
      testId="map-span"
    />
  );
}
