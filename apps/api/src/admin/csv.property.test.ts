/**
 * Feature: steps-rewards-app, Property 20: CSV export round-trips user rows
 * Validates: Requirements 25.2, 25.3, 25.6
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCsvUnprefixed, toCsv } from './csv.js';

/** True when the string has no lone surrogates (local stand-in for String.prototype.isWellFormed). */
function isWellFormed(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return false;
    }
  }
  return true;
}

const special = fc.constantFrom(
  '=', '+', '-', '@', '\t', '\r', "'", '"', ',', '\n', '\r\n', ' ', 'é', '日本', '😀', '',
);
// Mix of arbitrary unicode and strings built from tricky fragments / trigger-leading values.
const cell = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }).filter(isWellFormed),
  fc.array(special, { maxLength: 6 }).map((a) => a.join('')),
  fc.tuple(fc.constantFrom('=', '+', '-', '@', '\t', '\r', "'=", "''@", "'", '"='), fc.string({ maxLength: 6 }))
    .map(([a, b]) => a + b),
  fc.constant(''),
);
// Every record has at least one column; rows share a column count like a real export.
const table = fc
  .integer({ min: 1, max: 6 })
  .chain((cols) => fc.array(fc.array(cell, { minLength: cols, maxLength: cols }), { maxLength: 10 }));

describe('Property 20: CSV export round-trips user rows', () => {
  it('parseCsvUnprefixed(toCsv(rows)) equals rows', () => {
    fc.assert(
      fc.property(table, (rows) => {
        expect(parseCsvUnprefixed(toCsv(rows))).toEqual(rows);
      }),
      { numRuns: 200 },
    );
  });

  it('guards trigger-leading cells with a single leading quote', () => {
    for (const t of ['=', '+', '-', '@', '\t', '\r']) {
      const csv = toCsv([[`${t}x`]]);
      expect(csv.startsWith(`'${t}`) || csv.startsWith(`"'${t}`)).toBe(true);
      expect(parseCsvUnprefixed(csv)).toEqual([[`${t}x`]]);
    }
  });
});
