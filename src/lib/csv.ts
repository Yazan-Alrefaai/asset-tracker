/**
 * Reads CSV text the way spreadsheet apps write it: an optional BOM, "," or ";" between cells
 * (some Excel setups use ";"), quoted cells that may contain the separator, "" for a quote,
 * and line breaks; \r\n, \n or \r line endings.
 */
export function parseCsv(text: string): { rows: string[][]; delimiter: ',' | ';' } {
  const s = text.replace(/^﻿/, '');
  const delimiter = detectDelimiter(s);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += c;
      }
    } else if (c === '"' && cell === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // Drop blank lines (a trailing line break, or empty rows in the middle).
  return { rows: rows.filter((r) => r.some((x) => x.trim() !== '')), delimiter };
}

/** "," unless the first line has more ";" than "," outside quotes. */
function detectDelimiter(s: string): ',' | ';' {
  let commas = 0;
  let semis = 0;
  let quoted = false;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c === ',') commas++;
    else if (!quoted && c === ';') semis++;
  }
  return semis > commas ? ';' : ',';
}

/**
 * True when the text was decoded from a non-UTF-8 file (Excel's plain "CSV" save turns Arabic into
 * another encoding): the decoder leaves replacement characters behind.
 */
export function looksGarbled(text: string): boolean {
  return text.includes('�');
}
