import { describe, expect, it } from 'vitest';
import { darkTheme, isThemePreference, lightTheme, resolveScheme, themeFor } from './theme';

describe('theme selection', () => {
  it('follows the OS when the preference is system', () => {
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', 'dark')).toBe('dark');
  });

  it('falls back to dark when the OS scheme is unknown', () => {
    expect(resolveScheme('system', null)).toBe('dark');
    expect(resolveScheme('system', undefined)).toBe('dark');
  });

  it('an explicit choice overrides the OS', () => {
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });

  it('maps schemes to theme objects', () => {
    expect(themeFor('light')).toBe(lightTheme);
    expect(themeFor('dark')).toBe(darkTheme);
    expect(lightTheme.dark).toBe(false);
    expect(darkTheme.dark).toBe(true);
  });

  it('validates stored preferences', () => {
    expect(isThemePreference('system')).toBe(true);
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('blue')).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });
});
