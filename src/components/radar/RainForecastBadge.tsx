import { useTranslation } from '../../i18n';

/**
 * A dalt del mapa mentre es veu la pluja prevista a 6 dies: que és la d'un model i no la imatge del radar, de quin i quines
 * hores cobreix. Al mateix lloc que la projecció del radar (ProjectionBadge), en el violeta dels seus colors.
 */
export function RainForecastBadge({ detail }: { detail: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-x-0 top-[max(env(safe-area-inset-top,14px),14px)] z-[999] flex justify-center px-[68px] sm:px-24 pointer-events-none">
      <div data-testid="rain-forecast-badge" className="max-w-full flex flex-col items-center gap-1 px-3 py-2 rounded-xl bg-[#050810]/90 border border-dashed border-violet-300/75 text-center">
        <span className="font-mono font-extrabold uppercase text-[11px] leading-[13px] tracking-[0.06em] text-violet-200">{t('rainForecastTag', 'Pluja prevista')}</span>
        {detail && <span className="text-xs leading-[14px] text-slate-200">{detail}</span>}
      </div>
    </div>
  );
}
