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
  disabled?: boolean;
}

export function isEngineTier(tier: QualityTier): tier is EngineQualityTier {
  return tier === 'fast_gpu' || tier === 'studio';
}

export function QualityPicker({
  value,
  onChange,
  supportedTiers = ENGINE_TIERS,
  disabled = false,
}: QualityPickerProps) {
  const engineTier = isEngineTier(value.tier);

  return (
    <fieldset className="picker" disabled={disabled}>
      <legend className="picker__legend">ระดับคุณภาพ</legend>

      <div className="tier-grid" role="group" aria-label="เลือกระดับคุณภาพ">
        {QUALITY_TIERS.map((tier) => {
          const unsupported = isEngineTier(tier) && !supportedTiers.includes(tier);
          return (
            <button
              key={tier}
              type="button"
              className={`tier${value.tier === tier ? ' tier--active' : ''}`}
              aria-pressed={value.tier === tier}
              onClick={() => onChange({ ...value, tier })}
            >
              <span className="tier__label">{TIER_LABEL_TH[tier]}</span>
              <span className="tier__hint">
                {unsupported ? 'เอนจินนี้ยังไม่รองรับ' : TIER_HINT_TH[tier]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="segmented" role="group" aria-label="โหมดเสียงร้อง">
        {VOCAL_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className={`segmented__item${value.vocalMode === mode ? ' segmented__item--active' : ''}`}
            aria-pressed={value.vocalMode === mode}
            onClick={() => onChange({ ...value, vocalMode: mode })}
            disabled={!engineTier}
          >
            {VOCAL_MODE_LABEL_TH[mode]}
          </button>
        ))}
      </div>

      <label className={`checkbox${engineTier ? '' : ' checkbox--muted'}`}>
        <input
          type="checkbox"
          checked={value.ultraOverlap}
          disabled={!engineTier}
          onChange={(event) => onChange({ ...value, ultraOverlap: event.target.checked })}
        />
        <span>
          Ultra overlap (overlap 8) — แยกเสียงละเอียดขึ้น ใช้เวลานานขึ้น
        </span>
      </label>
    </fieldset>
  );
}
