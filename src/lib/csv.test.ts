import { describe, expect, it } from 'vitest';
import { cellText, csvCell, looksGarbled, parseCsv } from './csv';

describe('reading CSV', () => {
  it('reads simple rows and drops the BOM and blank lines', () => {
    expect(parseCsv('﻿date,amount\r\n2026-12-01,5\r\n\r\n2026-12-02,7\r\n')).toEqual({
      rows: [
        ['date', 'amount'],
        ['2026-12-01', '5'],
        ['2026-12-02', '7'],
      ],
      delimiter: ',',
    });
  });

  it('keeps commas, quotes and line breaks inside quoted cells', () => {
    const { rows } = parseCsv('note,amount\n"مولدة, ""تشرين""\nسطر ثانٍ",25000\n');
    expect(rows[1]).toEqual(['مولدة, "تشرين"\nسطر ثانٍ', '25000']);
  });

  it('accepts ";" between cells (some Excel setups) and old Mac line endings', () => {
    const { rows, delimiter } = parseCsv('date;note;amount\r2026-12-01;"a;b";1,5\r');
    expect(delimiter).toBe(';');
    expect(rows).toEqual([
      ['date', 'note', 'amount'],
      ['2026-12-01', 'a;b', '1,5'],
    ]);
  });

  it('keeps empty cells and a last line without a line break', () => {
    expect(parseCsv('a,b,c\n1,,3').rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });

  it('spots text decoded from a non-UTF-8 file', () => {
    expect(looksGarbled('salary,\uFFFD\uFFFD')).toBe(true);
    expect(looksGarbled('راتب,900')).toBe(false);
  });
});

describe('writing CSV cells', () => {
  it('quotes a cell with a comma, a quote or a line break', () => {
    expect(['plain', 'مولدة, "تشرين"', 'a\nb', 'a\rb', '', null, undefined].map(csvCell)).toEqual([
      'plain',
      '"مولدة, ""تشرين"""',
      '"a\nb"',
      '"a\rb"',
      '',
      '',
      '',
    ]);
  });

  it('puts an apostrophe before text a spreadsheet would run as a formula', () => {
    expect(['=1+1', '+963 944 123 456', '-10% discount', '@SUM(1)', '\tindented', '=HYPERLINK("http://x","y")'].map(csvCell)).toEqual([
      "'=1+1",
      "'+963 944 123 456",
      "'-10% discount",
      "'@SUM(1)",
      "'\tindented",
      `"'=HYPERLINK(""http://x"",""y"")"`,
    ]);
    expect(csvCell('\rx')).toBe(`"'\rx"`);
  });

  it('writes numbers as they are, negative ones too', () => {
    expect([-5, 0, 12.5, 25000].map(csvCell)).toEqual(['-5', '0', '12.5', '25000']);
  });

  it('reading takes that apostrophe off again, and nothing else', () => {
    for (const text of ['=1+1', '+963', '-10%', '@x', '\tx', '\rx', "'=x", "''+x", "'plain", "it's", '5', 'plain']) {
      const [[cell]] = parseCsv(`${csvCell(text)}\n`).rows;
      expect(cellText(cell), JSON.stringify(text)).toBe(text);
    }
    expect(cellText("'5")).toBe("'5");
  });
});
