// src/components/radar/MapSpanToggle.tsx
// Amb la temperatura de fons, quines hores es miren al radar: «Radar», les de les seves imatges (el que ha passat i la
// projecció, amb la pluja a sobre), o «6 dies», les de la previsió, amb la barra de la temperatura i sense la pluja.
import { useTranslation } from '../../i18n';
import { MapModeToggle } from './MapModeToggle';

export type MapSpan = 'radar' | 'forecast';

export function MapSpanToggle({ span, onChange }: { span: MapSpan; onChange: (span: MapSpan) => void }) {
  const { t } = useTranslation();
  return (
    <MapModeToggle<MapSpan>
      options={[
        { value: 'radar', label: t('btnRadar', 'Radar') },
        { value: 'forecast', label: t('mapSpanForecast', '6 dies') }
      ]}
      value={span}
      onChange={onChange}
      label={t('mapSpanLabel', 'Hores que es veuen')}
      accent="cyan"
      testId="map-span"
    />
  );
}
