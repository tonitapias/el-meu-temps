import { useTranslation } from '../../i18n';

/**
 * A dalt del mapa mentre es veu una imatge projectada: que no és mesurada, i què és la pluja en gris de sota
 * (syncRainNow, useRadarAnimation). Entre els botons de zoom i el de capes.
 */
export function ProjectionBadge({ minutes, showsGrey }: { minutes: number; showsGrey: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-x-0 top-[max(env(safe-area-inset-top,14px),14px)] z-[999] flex justify-center px-[68px] sm:px-24 pointer-events-none">
      <div data-testid="radar-projection" className="max-w-full flex flex-col items-center gap-1 px-3 py-2 rounded-xl bg-[#050810]/90 border border-dashed border-amber-200/75 text-center">
        <span className="font-mono font-extrabold uppercase text-[11px] leading-[13px] tracking-[0.06em] text-amber-200">{t('radarProjectionTag', { n: minutes })}</span>
        {showsGrey && <span className="text-xs leading-[14px] text-slate-200">{t('radarProjectionGrey')}</span>}
      </div>
    </div>
  );
}
