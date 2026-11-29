import { describe, it, expect } from 'vitest';
import {
  textKind,
  decodeText,
  stripMarkdownLines,
  textToLines,
  parseTextFile,
  NotTextError,
} from '../src/textfile';
import { extractNumbers, DEFAULT_OPTIONS } from '../src/extract';

const buf = (bytes: number[]) => new Uint8Array(bytes).buffer;
const utf8 = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe('文件类型', () => {
  it('按扩展名或 MIME 类型识别', () => {
    expect(textKind('report.TXT')).toBe('txt');
    expect(textKind('notes.md')).toBe('md');
    expect(textKind('notes.markdown')).toBe('md');
    expect(textKind('x', 'text/markdown')).toBe('md');
    expect(textKind('x', 'text/plain')).toBe('txt');
    expect(textKind('report.pdf', 'application/pdf')).toBeNull();
    expect(textKind('data.csv', 'text/csv')).toBeNull();
  });
});

describe('编码识别', () => {
  it('UTF-8（有无 BOM）', () => {
    expect(decodeText(utf8('收入 1,234'))).toEqual({ text: '收入 1,234', encoding: 'UTF-8' });
    expect(decodeText(buf([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('收入')]))).toEqual({
      text: '收入',
      encoding: 'UTF-8',
    });
  });

  it('GBK 编码的中文文本（中文 Windows 记事本常见）', () => {
    // “营业收入 1,234.56\n” 的 GBK 字节
    const gbk = [211, 170, 210, 181, 202, 213, 200, 235, 32, 49, 44, 50, 51, 52, 46, 53, 54, 10];
    const d = decodeText(buf(gbk));
    expect(d.encoding).toBe('GB18030');
    expect(d.text).toBe('营业收入 1,234.56\n');
  });

  it('UTF-16LE（带 BOM）', () => {
    const s = '收入 9,876';
    const bytes = [0xff, 0xfe];
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      bytes.push(c & 0xff, c >> 8);
    }
    expect(decodeText(buf(bytes))).toEqual({ text: s, encoding: 'UTF-16LE' });
  });

  it('拒绝二进制文件', () => {
    const zipLike = [0x50, 0x4b, 0x03, 0x04, ...Array(200).fill(0)];
    expect(() => decodeText(buf(zipLike))).toThrow(NotTextError);
  });
});

describe('Markdown 清理', () => {
  it('去除链接/图片地址、front matter、HTML、列表序号，但保留行数', () => {
    const md = [
      '---', // 1
      'date: 2024-03-31', // 2
      'id: 98765', // 3
      '---', // 4
      '# 2024 年报摘要', // 5
      '', // 6
      '详见[附注 15](https://example.com/report/2024/123456.pdf)。', // 7
      '![图 3](images/chart_778899.png)', // 8
      '12. 营业收入 5,432,100.00', // 9
      '<span style="width: 300px">应收账款 88,888.00</span>', // 10
      '```', // 11
      '存货 7,654.32', // 12
      '```', // 13
      '[ref]: https://example.com/556677', // 14
      '| 项目 | 金额 |', // 15
      '| 现金 | 1,000.00 |', // 16
    ];
    const out = stripMarkdownLines(md);
    expect(out).toHaveLength(md.length);
    expect(out.slice(0, 4).join('')).toBe('');
    expect(out[6]).toContain('附注 15');
    expect(out[6]).not.toContain('123456');
    expect(out[7]).not.toContain('778899');
    expect(out[8]).not.toMatch(/^12\./);
    expect(out[8]).toContain('5,432,100.00');
    expect(out[9]).toContain('88,888.00');
    expect(out[9]).not.toContain('300');
    expect(out[10]).toBe('');
    expect(out[11]).toBe('存货 7,654.32'); // 代码块内容保留
    expect(out[13]).toBe('');

    const units = textToLines(md.join('\n'), 'md');
    const nums = extractNumbers(units, DEFAULT_OPTIONS).numbers;
    expect(nums.map((n) => [n.page, n.raw])).toEqual([
      [9, '5,432,100.00'],
      [10, '88,888.00'],
      [12, '7,654.32'],
      [16, '1,000.00'],
    ]);
  });

  it('普通 TXT 不做 Markdown 处理', () => {
    const units = textToLines('# 12. 注释\n营业收入 1,234\n\n成本 567', 'txt');
    expect(units.map((u) => u.page)).toEqual([1, 2, 4]);
    expect(units[0].text).toBe('# 12. 注释');
  });
});

describe('按行定位', () => {
  it('行号对应原文件（含 CRLF 与空行）', () => {
    const parsed = parseTextFile(utf8('标题\r\n\r\n收入 1,234\r\n成本 5,678\r\n'), 'txt');
    expect(parsed.lineCount).toBe(5);
    const nums = extractNumbers(parsed.units, DEFAULT_OPTIONS).numbers;
    expect(nums.map((n) => [n.page, n.raw])).toEqual([
      [3, '1,234'],
      [4, '5,678'],
    ]);
  });

  it('行号范围筛选', () => {
    const units = textToLines('100\n200\n300\n400', 'txt');
    const nums = extractNumbers(units, { ...DEFAULT_OPTIONS, pageFrom: 2, pageTo: 3 }).numbers;
    expect(nums.map((n) => n.raw)).toEqual(['200', '300']);
  });
});

describe('网址与邮箱（所有文件类型）', () => {
  it('排除网址和邮箱中的数字', () => {
    const r = extractNumbers(
      [{ page: 1, text: '下载：https://ir.example.com/2024/report_123456.pdf 或 www.example.com/778899 联系 ir2024@example.com 收入 4,321' }],
      DEFAULT_OPTIONS,
    );
    expect(r.numbers.map((n) => n.raw)).toEqual(['4,321']);
    expect(r.excluded.url).toBeGreaterThanOrEqual(4);
  });
});
