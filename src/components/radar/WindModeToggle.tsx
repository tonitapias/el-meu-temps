// src/components/radar/WindModeToggle.tsx
// Què es veu al mapa de vent: el vent mitjà a 10 m, les ratxes o el corrent en jet. Amb les ratxes, les partícules
// continuen amb el vent (per on bufa) i el canvi és només de colors, amb la mateixa escala per poder comparar l'un i
// l'altre; amb el jet, colors i partícules són el vent a 250 hPa, amb una escala pròpia.
import { useTranslation } from '../../i18n';
import type { WindColorMode } from '../../utils/windField';
import { MapModeToggle } from './MapModeToggle';

interface WindModeToggleProps {
  mode: WindColorMode;
  onChange: (mode: WindColorMode) => void;
}

export function WindModeToggle({ mode, onChange }: WindModeToggleProps) {
  const { t } = useTranslation();
  return (
    <MapModeToggle<WindColorMode>
      options={[
        { value: 'wind', label: t('windModeWind', 'Vent') },
        { value: 'gusts', label: t('windModeGusts', 'Ratxes') },
        { value: 'jet', label: t('windModeJet', 'Jet') }
      ]}
      value={mode}
      onChange={onChange}
      label={t('windModeLabel', 'Què mostren els colors')}
      accent="emerald"
      testId="wind-mode"
    />
  );
}
