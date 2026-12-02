import { describe, expect, test } from 'vitest';
import { detectPlatform, historyKey } from './keys.ts';

const press = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}, code = '') => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('history keys', () => {
  test('reads the platform from userAgentData, else navigator.platform', () => {
    expect(detectPlatform({ userAgentData: { platform: 'macOS' }, platform: 'Linux x86_64' })).toBe('mac');
    expect(detectPlatform({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe('other');
    expect(detectPlatform({ userAgentData: { platform: '' }, platform: 'MacIntel' })).toBe('mac');
    expect(detectPlatform({ platform: 'iPad' })).toBe('mac');
    expect(detectPlatform({ platform: 'Linux x86_64' })).toBe('other');
    expect(detectPlatform({})).toBe('other');
  });

  test('on a Mac: ⌘Z back, ⇧⌘Z forward; Ctrl does nothing', () => {
    expect(historyKey(press('z', { metaKey: true }), 'mac')).toBe('back');
    expect(historyKey(press('Z', { metaKey: true, shiftKey: true }), 'mac')).toBe('forward');
    expect(historyKey(press('z', { ctrlKey: true }), 'mac')).toBeNull();
    expect(historyKey(press('y', { metaKey: true }), 'mac')).toBeNull();
    expect(historyKey(press('z', { metaKey: true, altKey: true }), 'mac')).toBeNull();
  });

  test('elsewhere: Ctrl+Z back, Ctrl+Shift+Z and Ctrl+Y forward; the Meta key does nothing', () => {
    expect(historyKey(press('z', { ctrlKey: true }), 'other')).toBe('back');
    expect(historyKey(press('Z', { ctrlKey: true, shiftKey: true }), 'other')).toBe('forward');
    expect(historyKey(press('y', { ctrlKey: true }), 'other')).toBe('forward');
    expect(historyKey(press('z', { metaKey: true }), 'other')).toBeNull();
    expect(historyKey(press('z'), 'other')).toBeNull();
    expect(historyKey(press('x', { ctrlKey: true }), 'other')).toBeNull();
  });

  test('a layout without Latin letters goes by where the keys are', () => {
    expect(historyKey(press('я', { ctrlKey: true }, 'KeyZ'), 'other')).toBe('back');
    expect(historyKey(press('н', { ctrlKey: true }, 'KeyY'), 'other')).toBe('forward');
    // A Latin layout with Z elsewhere goes by the letter.
    expect(historyKey(press('w', { ctrlKey: true }, 'KeyZ'), 'other')).toBeNull();
  });
});
