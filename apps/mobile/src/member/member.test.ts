import { describe, expect, it } from 'vitest';
import { toIsoDob } from './dob';
import { formatMinutes } from './format';

describe('toIsoDob', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  it('accepts real past dates and pads them', () => {
    expect(toIsoDob('5', '3', '1990', now)).toBe('1990-03-05');
  });
  it('rejects impossible, future or partial dates', () => {
    expect(toIsoDob('31', '2', '2000', now)).toBeNull();
    expect(toIsoDob('1', '1', '2030', now)).toBeNull();
    expect(toIsoDob('1', '1', '99', now)).toBeNull();
    expect(toIsoDob('1', '13', '1990', now)).toBeNull();
  });
});

describe('formatMinutes', () => {
  it('formats hours and minutes', () => {
    expect(formatMinutes(40)).toBe('40m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatMinutes(95)).toBe('1h 35m');
  });
});
