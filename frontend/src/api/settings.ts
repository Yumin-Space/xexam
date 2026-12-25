import type { Settings, SettingsAnswer } from '../types/api.ts';
import { READ_MS, getJson, postJson } from './client.ts';

export const fetchSettings = (): Promise<SettingsAnswer> => getJson<SettingsAnswer>('/api/settings', { timeoutMs: READ_MS });
/** (one change after the other: one that hangs must not hold up the next ones for ever) */
export const saveSettings = (patch: Partial<Settings>): Promise<SettingsAnswer> => postJson<SettingsAnswer>('/api/settings', patch, { timeoutMs: READ_MS });
/** Restores theme, UI language, auto-advance and answer effects to their defaults */
export const resetSettings = (): Promise<SettingsAnswer> => postJson<SettingsAnswer>('/api/settings/reset', undefined, { timeoutMs: READ_MS });
