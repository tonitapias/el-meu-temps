// src/components/radar/MapSpanToggle.tsx
// Quines hores es miren al radar. Sempre s'obre amb les de les seves imatges (el que ha passat i la projecció, amb la pluja a
// sobre). «6 dies» és la previsió del model: la de la temperatura, si és la imatge de fons, o la de la pluja, si la capa és
// encesa. Amb un satèl·lit («Núvols HD» o «Masses d'aire»), «24 h» són les seves imatges de les últimes 24 hores, sense la
// pluja; llavors les hores del radar es diuen «2 h».
import { useTranslation } from '../../i18n';
import { MapModeToggle } from './MapModeToggle';

/** Les hores del radar, la previsió a 6 dies de la temperatura («forecast») o de la pluja («rain») o les últimes 24 h del satèl·lit. */
export type MapSpan = 'radar' | 'forecast' | 'rain' | 'history';

interface MapSpanToggleProps {
  span: MapSpan;
  /** Quina previsió hi ha amb les capes triades, si n'hi ha cap. */
  forecast: 'forecast' | 'rain' | null;
  /** El fons és un satèl·lit amb les últimes 24 h. */
  history: boolean;
  onChange: (span: MapSpan) => void;
}

export function MapSpanToggle({ span, forecast, history, onChange }: MapSpanToggleProps) {
  const { t } = useTranslation();
  return (
    <MapModeToggle<MapSpan>
      options={[
        { value: 'radar', label: history ? t('mapSpanRecent', '2 h') : t('btnRadar', 'Radar') },
        ...(history ? [{ value: 'history' as const, label: t('mapSpanHistory', '24 h'), title: t('radarTitleSubHistory', 'Satèl·lit, últimes 24 h') }] : []),
        ...(forecast ? [{
          value: forecast,
          label: t('mapSpanForecast', '6 dies'),
          title: forecast === 'rain' ? t('radarTitleSubRain', 'Pluja, previsió 6 dies') : t('radarTitleSubForecast', 'Temperatura, previsió 6 dies')
        }] : [])
      ]}
      value={span}
      onChange={onChange}
      label={t('mapSpanLabel', 'Hores que es veuen')}
      accent="cyan"
      testId="map-span"
    />
  );
}
