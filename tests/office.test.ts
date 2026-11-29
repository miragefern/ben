import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  officeKind,
  parseOffice,
  parseCsv,
  detectDelimiter,
  parseDocxXml,
  cleanWordText,
  splitDocTable,
  sequenceColumns,
  columnName,
  plainNumber,
  gridToUnits,
  UnsupportedDocError,
  type OfficeKind,
} from '../src/office';
import { extractNumbers, DEFAULT_OPTIONS } from '../src/extract';

const fixture = (name: string) => {
  const b = readFileSync(join(import.meta.dirname, 'fixtures', name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

async function analyze(name: string, kind: OfficeKind) {
  const doc = await parseOffice(fixture(name), kind, name);
  return { doc, ex: extractNumbers(doc.units, DEFAULT_OPTIONS) };
}

describe('文件类型识别', () => {
  it('按扩展名识别', () => {
    expect(officeKind('a.XLSX')).toBe('xlsx');
    expect(officeKind('a.xlsm')).toBe('xlsx');
    expect(officeKind('a.xls')).toBe('xls');
    expect(officeKind('a.ods')).toBe('ods');
    expect(officeKind('a.csv')).toBe('csv');
    expect(officeKind('a.tsv')).toBe('csv');
    expect(officeKind('a.docx')).toBe('docx');
    expect(officeKind('a.doc')).toBe('doc');
    expect(officeKind('a.pdf')).toBeNull();
    expect(officeKind('a.txt')).toBeNull();
  });
});

describe('Excel / ODS（LibreOffice 生成的真实文件）', () => {
  // 每张样例：资产负债表 20 行 × 2 个金额 + 利润表 5 个金额
  it.each([
    ['report.xlsx', 'xlsx'],
    ['report.xls', 'xls'],
    ['report.ods', 'ods'],
  ] as const)('%s：金额、单元格定位、排除日期/百分比/序号列', async (name, kind) => {
    const { doc, ex } = await analyze(name, kind);
    expect(doc.unit).toBe('cell');
    expect(doc.sheets).toBe(2);
    expect(ex.numbers).toHaveLength(45);
    // 千分位格式的显示值
    expect(ex.numbers[0].loc).toBe('资产负债表!C2');
    expect(ex.numbers[0].raw).toMatch(/^\d{1,3}(,\d{3})*\.\d{2}$/);
    expect(ex.numbers[0].context).toContain('【');
    // 序号列 1–20 + 利润表中的“附注 15”
    expect(ex.excluded.ordinal).toBe(21);
    // 百分比格式单元格（显示为 x.xx%）
    expect(ex.excluded.percent).toBe(20);
    // 日期格式单元格（Excel 中存为序列号 45657）：每个日期 3 个数字
    expect(ex.excluded.date).toBe(60);
    // General 格式的超大数字不会被科学计数法拆开
    const big = ex.numbers.find((n) => n.loc === '利润表!B6')!;
    expect(big.raw).toBe('123456789012346000'); // Excel 只保留 15 位有效数字
  });
});

describe('CSV', () => {
  it('GBK 编码、分号分隔、引号内的千分位金额', async () => {
    const { doc, ex } = await analyze('report-gbk.csv', 'csv');
    expect(doc.encoding).toBe('GB18030');
    expect(doc.rows).toBe(21);
    expect(ex.numbers).toHaveLength(40);
    expect(ex.excluded.percent).toBe(20);
    expect(ex.numbers[0].loc).toBe('B2');
    expect(ex.numbers[0].raw).toContain(',');
    expect(ex.numbers[0].context).toMatch(/^\S+ \| 【/);
  });

  it('解析引号、转义引号、引号内换行与 sep= 首行', () => {
    expect(parseCsv('a,"b,c","d ""q""",e\r\n1,"2\n3",4', ',')).toEqual([
      ['a', 'b,c', 'd "q"', 'e'],
      ['1', '2\n3', '4'],
    ]);
    expect(parseCsv('sep=;\nx;y\n1;2')).toEqual([
      ['x', 'y'],
      ['1', '2'],
    ]);
  });

  it('识别分隔符', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n"1,5";2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
  });

  it('逗号分隔时，每个字段单独识别（不会把 1,2,3 当成一个数）', () => {
    const rows = parseCsv('项目,金额\n收入,"1,234,567"\n成本,345');
    expect(rows).toEqual([
      ['项目', '金额'],
      ['收入', '1,234,567'],
      ['成本', '345'],
    ]);
  });
});

describe('表格工具', () => {
  it('列名', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('序号列识别', () => {
    const cells = [1, 2, 3, 4, 5, 6].map((v, r) => ({ r: r + 1, c: 0, text: String(v), int: v }));
    const amounts = [120, 4500, 33, 980, 71, 2600].map((v, r) => ({ r: r + 1, c: 1, text: String(v), int: v }));
    expect([...sequenceColumns([...cells, ...amounts])]).toEqual([0]);
    const units = gridToUnits([...cells, ...amounts], 'S');
    expect(units.filter((u) => u.exclude === 'ordinal')).toHaveLength(6);
  });

  it('数值格式化不使用科学计数法并去掉浮点误差', () => {
    expect(plainNumber(1.2345e20)).toBe('123450000000000000000');
    expect(plainNumber(0.1 + 0.2)).toBe('0.3');
    expect(plainNumber(0.000015)).toBe('0.000015');
  });
});

describe('Word', () => {
  it.each([
    ['report.docx', 'docx'],
    ['report.doc', 'doc'],
  ] as const)('%s：正文与表格中的金额，排除日期、附注、百分比', async (name, kind) => {
    const { doc, ex } = await analyze(name, kind);
    expect(doc.unit).toBe('para');
    // 正文 1,234,567.89 + 表格 20 行 × 2 + 结尾 98,765.43
    expect(ex.numbers).toHaveLength(42);
    const raws = ex.numbers.map((n) => n.raw);
    expect(raws).toContain('1,234,567.89');
    expect(raws).toContain('98,765.43');
    expect(ex.excluded.percent).toBe(2);
    // “附注 15” 与表格附注栏的“七、1”…“七、20”
    expect(ex.excluded.ordinal).toBe(21);
  });

  it.each([
    ['report.docx', 'docx'],
    ['report.doc', 'doc'],
  ] as const)('%s：段落与表格行定位', async (name, kind) => {
    const { doc, ex } = await analyze(name, kind);
    expect(doc.tables).toBe(1);
    expect(ex.numbers[0].loc).toBe('第 2 段');
    expect(ex.numbers[1].loc).toBe('表 1 第 2 行');
    expect(ex.numbers[40].loc).toBe('表 1 第 21 行');
    expect(ex.numbers[41]).toMatchObject({ raw: '98,765.43', loc: '第 4 段' });
  });

  it('doc：还原表格行（含空单元格）', () => {
    // 3 列：第二行中间单元格为空
    expect(splitDocTable('项目\x07附注\x07金额\x07\x07现金\x07\x071,000\x07\x07表后正文')).toEqual({
      rows: [
        ['项目', '附注', '金额'],
        ['现金', '', '1,000'],
      ],
      rest: '表后正文',
    });
    // 找不到一致的列数时放弃还原（整段作为一个单元）
    expect(splitDocTable('a\x07b\x07\x07c\x07')).toBeNull();
  });

  it('docx：跳过修订删除的文字、域代码和兼容副本，支持嵌套表格', () => {
    const xml = `<w:document><w:body>
      <w:p><w:r><w:t>收入 1,111.00</w:t></w:r><w:del><w:r><w:delText>2,222.00</w:delText></w:r></w:del></w:p>
      <w:p><w:r><w:instrText> PAGE 3,333 </w:instrText></w:r><w:r><w:t xml:space="preserve">成本 &amp; 费用 4,444.00</w:t></w:r></w:p>
      <w:p><mc:AlternateContent><mc:Choice><w:t>5,555.00</w:t></mc:Choice><mc:Fallback><w:t>5,555.00</w:t></mc:Fallback></mc:AlternateContent></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>外层</w:t></w:r></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>6,666.00</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      </w:tc><w:tc><w:p><w:r><w:t>7,777.00</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    </w:body></w:document>`;
    const doc = parseDocxXml(xml);
    const ex = extractNumbers(doc.units, DEFAULT_OPTIONS);
    expect(ex.numbers.map((n) => [n.loc, n.raw])).toEqual([
      ['第 1 段', '1,111.00'],
      ['第 2 段', '4,444.00'],
      ['第 3 段', '5,555.00'],
      ['表 2 第 1 行', '6,666.00'],
      ['表 1 第 1 行', '7,777.00'],
    ]);
    expect(doc.units[1].text).toContain('成本 & 费用');
  });

  it('doc：清理域代码与控制字符', () => {
    expect(cleanWordText('见\x13 PAGEREF _Toc123 \\h \x1412\x15页')).toBe('见12页');
    expect(cleanWordText('\x13 HYPERLINK "http://x/2024" \x15链接')).toBe('链接');
    expect(cleanWordText('a\x07b\x07\x0bc\x01')).toBe('a\tb\t c');
  });

  it('拒绝伪装成 xlsx / ods 的文本文件，但允许 HTML 格式的 .xls', async () => {
    const text = new TextEncoder().encode('not really an xlsx').buffer as ArrayBuffer;
    await expect(parseOffice(text, 'xlsx')).rejects.toBeInstanceOf(UnsupportedDocError);
    await expect(parseOffice(text, 'ods')).rejects.toBeInstanceOf(UnsupportedDocError);
    const html = '<html><body><table><tr><td>收入</td><td>1,234.00</td></tr><tr><td>成本</td><td>567.00</td></tr></table></body></html>';
    const doc = await parseOffice(new TextEncoder().encode(html).buffer as ArrayBuffer, 'xls');
    expect(extractNumbers(doc.units, DEFAULT_OPTIONS).numbers.map((n) => [n.loc, n.raw])).toEqual([
      ['Sheet1!B1', '1,234.00'],
      ['Sheet1!B2', '567.00'],
    ]);
  });

  it('拒绝伪装成 doc 的其他文件', async () => {
    await expect(parseOffice(new TextEncoder().encode('not a doc').buffer as ArrayBuffer, 'doc')).rejects.toBeInstanceOf(
      UnsupportedDocError,
    );
    await expect(parseOffice(new TextEncoder().encode('not a zip').buffer as ArrayBuffer, 'docx')).rejects.toBeInstanceOf(
      UnsupportedDocError,
    );
  });
});
