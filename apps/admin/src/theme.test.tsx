import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeSwitch } from './components/ThemeSwitch.js';
import { applyTheme, readPreference } from './theme.js';

// Node 26 exposes its own (disabled) localStorage global that shadows jsdom's, so use a memory stub.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

describe('admin theme', () => {
  it('defaults to system and resolves to light when the OS preference is unknown', () => {
    expect(readPreference()).toBe('system');
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('ignores invalid stored values', () => {
    localStorage.setItem('fitbro.admin.theme', 'neon');
    expect(readPreference()).toBe('system');
  });

  it('switching to dark sets data-theme and persists the choice', async () => {
    render(<ThemeSwitch />);
    await userEvent.click(screen.getByRole('button', { name: 'Dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('fitbro.admin.theme')).toBe('dark');
    expect(screen.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Light theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
