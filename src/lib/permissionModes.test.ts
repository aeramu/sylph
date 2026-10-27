import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PermissionMode } from '../types';
import { getDefaultPermissionMode, saveDefaultPermissionMode } from './permissionModes';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  });
});

afterEach(() => vi.unstubAllGlobals());

it('defaults new chats to safe when no preference is saved', () => {
  expect(getDefaultPermissionMode()).toBe('safe');
});

it.each<PermissionMode>(['read-only', 'safe', 'ai', 'relaxed'])('persists %s as the default for later new chats', (mode) => {
  saveDefaultPermissionMode(mode);
  expect(localStorage.getItem('sylph.permissionMode')).toBe(mode);
  expect(getDefaultPermissionMode()).toBe(mode);
  expect(getDefaultPermissionMode()).toBe(mode);
});

it('falls back to safe for invalid stored preferences', () => {
  localStorage.setItem('sylph.permissionMode', 'invalid');
  expect(getDefaultPermissionMode()).toBe('safe');
});

it('still works when browser storage is unavailable', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => { throw new Error('Storage blocked'); },
    setItem: () => { throw new Error('Storage blocked'); },
  });
  expect(getDefaultPermissionMode()).toBe('safe');
  expect(() => saveDefaultPermissionMode('read-only')).not.toThrow();
});
