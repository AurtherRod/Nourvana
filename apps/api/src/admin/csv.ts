/**
 * Pure CSV serialization for admin exports (Requirement 25.2, 25.3, 25.6).
 *
 * Encoding: UTF-8 text, records separated by CRLF, fields quoted per RFC 4180 when they contain
 * a comma, double quote, CR or LF (quotes doubled).
 *
 * Formula-injection prefixing (25.2): a string cell that starts with `=`, `+`, `-`, `@`, TAB or CR
 * gets one leading single quote. To make the reversal unambiguous, a cell that already starts with
 * zero or more single quotes followed by one of those trigger characters (for example the literal
 * text `'=1`) is prefixed too.
 *
 * Reversal rule (`unprefixFormula`): if a cell matches `^'+[=+\-@\t\r]`, remove exactly one leading
 * single quote; otherwise leave it unchanged. This is the exact inverse of the prefixing rule, so
 * `unprefixFormula(prefixFormula(s)) === s` for every string `s`.
 *
 * Numbers are written with `String(n)` and never prefixed (they are not text). `null`/`undefined`
 * are written as empty fields.
 */

export type CsvCell = string | number | null | undefined;

const TRIGGER = /^'*[=+\-@\t\r]/;
const PREFIXED = /^'+[=+\-@\t\r]/;

/** Adds the formula-injection guard to a text cell. */
export const prefixFormula = (s: string): string => (TRIGGER.test(s) ? `'${s}` : s);

/** Reverses `prefixFormula`. */
export const unprefixFormula = (s: string): string => (PREFIXED.test(s) ? s.slice(1) : s);

const NEEDS_QUOTES = /[",\r\n]/;

function encodeCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return '';
  const text = typeof cell === 'number' ? String(cell) : prefixFormula(cell);
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One CSV record including the terminating CRLF. */
export function csvRecord(cells: readonly CsvCell[]): string {
  // A record with a single empty field would otherwise be a blank line.
  if (cells.length === 1 && encodeCell(cells[0]) === '') return '""\r\n';
  return `${cells.map(encodeCell).join(',')}\r\n`;
}

/** Serializes rows (header row included by the caller) to a CSV string. */
export function toCsv(rows: Iterable<readonly CsvCell[]>): string {
  let out = '';
  for (const r of rows) out += csvRecord(r);
  return out;
}

/**
 * Parses RFC 4180 CSV into rows of raw strings (formula prefixes are kept; apply
 * `unprefixFormula` per cell, or use `parseCsvUnprefixed`). Accepts CRLF, LF or CR record
 * terminators outside quotes. A trailing terminator does not create an extra record.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let pending = false; // true when the current record has any content or separators
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      pending = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      pending = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      pending = false;
    } else {
      field += ch;
      pending = true;
    }
  }
  if (inQuotes) throw new Error('Malformed CSV: unterminated quoted field');
  if (pending) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Parses CSV and reverses the formula-injection prefix on every cell (round trip, 25.6). */
export const parseCsvUnprefixed = (text: string): string[][] =>
  parseCsv(text).map((r) => r.map(unprefixFormula));
