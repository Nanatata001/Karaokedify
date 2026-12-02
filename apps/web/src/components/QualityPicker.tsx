import type { EngineQualityTier, QualityTier, StudioVocalMode } from '../lib/contracts';
import { TIER_HINT_TH, TIER_LABEL_TH, VOCAL_MODE_LABEL_TH } from '../lib/th';

export const QUALITY_TIERS: QualityTier[] = ['instant', 'webgpu', 'fast_gpu', 'studio'];
export const ENGINE_TIERS: EngineQualityTier[] = ['fast_gpu', 'studio'];
const VOCAL_MODES: StudioVocalMode[] = ['keep_backing', 'clean_instrumental'];

export interface QualityChoice {
  tier: QualityTier;
  vocalMode: StudioVocalMode;
  ultraOverlap: boolean;
}

export interface QualityPickerProps {
  value: QualityChoice;
  onChange: (next: QualityChoice) => void;
  supportedTiers?: EngineQualityTier[];
  engineOnly?: boolean;
  disabled?: boolean;
}

export function isEngineTier(tier: QualityTier): tier is EngineQualityTier {
  return tier === 'fast_gpu' || tier === 'studio';
}

export function QualityPicker({
  value,
  onChange,
  supportedTiers = ENGINE_TIERS,
  engineOnly = false,
  disabled = false,
}: QualityPickerProps) {
  const tiers = engineOnly ? ENGINE_TIERS : QUALITY_TIERS;
  const engineTier = isEngineTier(value.tier);

  return (
    <fieldset className="picker" disabled={disabled}>
      <legend className="section-block__title">โหมดแยกเสียงร้อง</legend>

      <div className="tier-list" role="group" aria-label="เลือกระดับคุณภาพ">
        {tiers.map((tier) => {
          const active = value.tier === tier;
          const unsupported = isEngineTier(tier) && !supportedTiers.includes(tier);
          return (
            <button
              key={tier}
              type="button"
              className={`tier-row${active ? ' tier-row--active' : ''}`}
              aria-pressed={active}
              onClick={() => onChange({ ...value, tier })}
            >
              <span>
                <span className="tier-row__name">{TIER_LABEL_TH[tier]}</span>
                <span className="tier-row__hint">
                  {unsupported ? 'การ์ดจอปัจจุบันไม่แนะนำโหมดนี้' : TIER_HINT_TH[tier]}
                </span>
              </span>
              <span className="tier-row__dot" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      {engineTier && (
        <>
          <div className="segmented" role="group" aria-label="ลักษณะเสียงร้อง">
            {VOCAL_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                className={`segmented__item${value.vocalMode === mode ? ' segmented__item--active' : ''}`}
                aria-pressed={value.vocalMode === mode}
                onClick={() => onChange({ ...value, vocalMode: mode })}
              >
                {VOCAL_MODE_LABEL_TH[mode]}
              </button>
            ))}
          </div>

          {value.tier === 'studio' && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.ultraOverlap}
                onChange={(event) => onChange({ ...value, ultraOverlap: event.target.checked })}
              />
              <span>โหมดละเอียดพิเศษ (Overlap 8 — เนียนขึ้นแต่ใช้เวลาแยกนานขึ้น ~2 เท่า)</span>
            </label>
          )}
        </>
      )}
    </fieldset>
  );
}
