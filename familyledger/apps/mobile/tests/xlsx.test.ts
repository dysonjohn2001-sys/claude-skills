import { describe, expect, it } from 'vitest';
import { buildXlsx, crc32, toCsv } from '../src/lib/xlsx';

describe('CSV export', () => {
  it('quotes delimiters and neutralizes spreadsheet formulas', () => {
    const csv = toCsv([['Merchant', 'Amount'], ['=HYPERLINK("http://x")', 12.5], ['A, "B"', -3], ['@SUM(A1)', null]]);
    expect(csv.split('\r\n')).toEqual(['Merchant,Amount', `"'=HYPERLINK(""http://x"")",12.5`, `"A, ""B""",-3`, `'@SUM(A1),`]);
  });
  it('leaves negative numbers as numbers (not strings)', () => {
    expect(toCsv([[-5]])).toBe('-5');
  });
});

describe('XLSX export', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('produces a zip with the required workbook parts', () => {
    const bytes = buildXlsx([{ name: 'Summary', rows: [['k', 'v'], ['Income', 100.25]], money: [1] }, { name: 'Bad/Name?', rows: [['<x & y>']] }]);
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) expect(text).toContain(part);
    expect(text).toContain('&lt;x &amp; y&gt;');
    expect(text).toContain('<sheet name="Bad Name "');
    expect(text).toContain('<c r="B2" s="2"><v>100.25</v></c>');
  });
});
