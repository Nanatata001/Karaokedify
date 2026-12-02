// Extension settings persisted in chrome.storage.local (shared by popup + worker).

import type { EngineQualityTier } from '../../../contracts/types';
import { DEFAULT_CONFIG, type BridgeConfig } from './bridge';

export const SETTINGS_KEY = 'karaokedify:settings';

export interface ExtensionSettings extends BridgeConfig {
  tier: EngineQualityTier;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  ...DEFAULT_CONFIG,
  tier: 'fast_gpu',
};

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    const value = stored[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
    return { ...DEFAULT_SETTINGS, ...value };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const next = { ...(await loadSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}
