import type { PermissionMode } from '../types';

export interface PermissionModeOption {
  value: PermissionMode;
  label: string;
  description: string;
  tone?: 'warning';
}

const DEFAULT_PERMISSION_MODE_KEY = 'sylph.permissionMode';

export function getDefaultPermissionMode(): PermissionMode {
  try {
    const saved = localStorage.getItem(DEFAULT_PERMISSION_MODE_KEY);
    if (PERMISSION_MODE_OPTIONS.some((option) => option.value === saved)) return saved as PermissionMode;
  } catch {}
  return 'safe';
}

export function saveDefaultPermissionMode(mode: PermissionMode): void {
  try { localStorage.setItem(DEFAULT_PERMISSION_MODE_KEY, mode); } catch {}
}

export const PERMISSION_MODE_OPTIONS: PermissionModeOption[] = [
  { value: 'read-only', label: 'Read only', description: 'Inspect files; block changes and side effects' },
  { value: 'safe', label: 'Ask for approval', description: 'Allow safe workspace actions; ask before risky or external actions' },
  { value: 'ai', label: 'Auto approve', description: 'Let the model selected in Settings review safety' },
  { value: 'relaxed', label: 'Relaxed', description: 'Allow everything except catastrophic commands', tone: 'warning' },
];
