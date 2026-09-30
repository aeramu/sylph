import type { PermissionMode } from '../types';

export interface PermissionModeOption {
  value: PermissionMode;
  label: string;
  description: string;
  tone?: 'warning';
}

export const PERMISSION_MODE_OPTIONS: PermissionModeOption[] = [
  { value: 'read-only', label: 'Read only', description: 'Inspect files; block changes and side effects' },
  { value: 'safe', label: 'Ask for approval', description: 'Allow safe workspace actions; ask before risky or external actions' },
  { value: 'ai', label: 'Auto approve', description: 'Let the model selected in Settings review safety' },
  { value: 'relaxed', label: 'Relaxed', description: 'Allow everything except catastrophic commands', tone: 'warning' },
];
