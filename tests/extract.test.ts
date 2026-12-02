import { describe, it, expect } from 'vitest';
import { extractNumbers, findDuplicates, DEFAULT_OPTIONS } from '../src/extract';
import { generateDemo } from '../src/demo';
import { runTest } from '../src/benford';

const run = (text: string, opts = {}) =>
  extractNumbers([{ page: 1, text }], { ...DEFAULT_OPTIONS, ...opts });
const raws = (text: string, opts = {}) => run(text, opts).numbers.map((n) => n.raw);

describe('数字提取', () => {
  it('识别千分位、小数与括号负数', () => {
    expect(raws('营业收入 1,234,567.89 上期 (98,765.00) 其他 345.6')).toEqual([
      '1,234,567.89',
      '98,765.00',
      '345.6',
    ]);
  });

  it('全角数字被统一', () => {
    expect(raws('金额１２３，４５６')).toEqual(['123,456']);
  });

  it('排除年份和日期', () => {
    const r = run('截至2023年12月31日，2024-06-30，报告期 2022 收入 5,000');
    expect(r.numbers.map((n) => n.raw)).toEqual(['5,000']);
    expect(r.excluded.date).toBeGreaterThan(0);
    expect(r.excluded.year).toBe(1);
  });

  it('排除百分比', () => {
    const r = run('毛利率 35.6% 同比增长 12.3 个百分点 金额 789');
    expect(r.numbers.map((n) => n.raw)).toEqual(['789']);
    expect(r.excluded.percent).toBe(2);
    expect(raws('毛利率 35.6%', { excludePercent: false })).toEqual(['35.6']);
  });

  it('排除页码、序号和小数字', () => {
    const r = run('第 12 页 附注五、3 共 25 项 金额 1,000');
    expect(r.numbers.map((n) => n.raw)).toEqual(['1,000']);
  });

  it('排除中文附注引用与附注标题序号', () => {
    const r = run('详见附注 15 附注五、23 附注七(31) 注释 12 说明\n15、应收账款 88,888.00\n合计 1,234、5,678');
    expect(r.numbers.map((n) => n.raw)).toEqual(['88,888.00', '1,234', '5,678']);
    expect(r.excluded.ordinal).toBe(5);
  });

  it('排除型号和代码，但保留货币前缀', () => {
    expect(raws('5G 基站 ISO9001 代码 000001 RMB1,200 USD3,400')).toEqual(['1,200', '3,400']);
  });

  it('仅金额格式模式', () => {
    expect(raws('股票代码 600519 收入 12,345 单价 88.50', { amountsOnly: true })).toEqual(['12,345', '88.50']);
  });

  it('去重模式', () => {
    const r = run('合计 5,000 合计 5,000 另 6,000', { dedupe: true });
    expect(r.numbers.map((n) => n.raw)).toEqual(['5,000', '6,000']);
    expect(r.excluded.duplicate).toBe(1);
  });

  it('页码范围', () => {
    const r = extractNumbers(
      [
        { page: 1, text: '100' },
        { page: 2, text: '200' },
        { page: 3, text: '300' },
      ],
      { ...DEFAULT_OPTIONS, pageFrom: 2, pageTo: 2 },
    );
    expect(r.numbers.map((n) => n.raw)).toEqual(['200']);
  });

  it('记录上下文', () => {
    const [n] = run('应收账款 1,234.00 元').numbers;
    expect(n.context).toContain('【1,234.00】');
    expect(n.sig).toBe('123400');
  });

  it('重复数值统计', () => {
    const r = run('1,000 2,000 1,000 1,000 2,000 3,000');
    const d = findDuplicates(r.all); // 默认去重后，重复统计基于去重前的全部数字
    expect(r.numbers).toHaveLength(3);
    expect(d[0]).toMatchObject({ raw: '1,000', count: 3 });
    expect(d[1]).toMatchObject({ raw: '2,000', count: 2 });
  });
});

describe('示例数据', () => {
  it('自然数据符合、编造数据不符合', () => {
    const natural = extractNumbers(generateDemo('natural'));
    const fabricated = extractNumbers(generateDemo('fabricated'));
    expect(natural.numbers.length).toBeGreaterThan(1000);
    const nr = runTest('first', natural.numbers.map((n) => n.sig));
    const fr = runTest('first', fabricated.numbers.map((n) => n.sig));
    expect(['close', 'acceptable']).toContain(nr.conformity);
    expect(fr.conformity).toBe('nonconformity');
  });
});

describe('PDF 页眉页脚页码', () => {
  it('首末行单独的页码被识别为页码', async () => {
    const { markPageNumberLines } = await import('../src/pdftext');
    const text = markPageNumberLines('15\n资产负债表\n货币资金 12,345.00\n- 16 -');
    expect(text.split('\n')[0]).toBe('第 15 页');
    expect(text.split('\n')[3]).toBe('第 16 页');
    const r = extractNumbers([{ page: 15, text }], DEFAULT_OPTIONS);
    expect(r.numbers.map((n) => n.raw)).toEqual(['12,345.00']);
    expect(r.excluded.ordinal).toBe(2);
    // 正文中间单独成行的数字不受影响
    expect(markPageNumberLines('标题\n说明\n12\n合计\n结尾')).toBe('标题\n说明\n12\n合计\n结尾');
  });
});

describe('识别财务报告', () => {
  it('同时出现两类以上报表特征词才算财务报告', async () => {
    const { looksLikeFinancialReport } = await import('../src/extract');
    const page = (text: string) => [{ page: 1, text }];
    expect(looksLikeFinancialReport(page('合并资产负债表 … 合并利润表 … 营业收入 1,234'))).toBe(true);
    expect(looksLikeFinancialReport(page('Consolidated balance sheet … Earnings per share 1.23'))).toBe(true);
    expect(looksLikeFinancialReport(page('实验组样本量 120，平均值 35.6，标准差 4.2'))).toBe(false);
    expect(looksLikeFinancialReport(page('2024 年全国营业收入统计'))).toBe(false); // 只有一类
  });
});

describe('行末数字', () => {
  it('下一行开头的词不会被当成上一行数字的单位', () => {
    const r = extractNumbers([{ page: 1, text: 'Inventories 9,560.23\nEmployee benefits payable 1,234.00\n合计 5,678\n年度报告' }], DEFAULT_OPTIONS);
    expect(r.numbers.map((n) => n.raw)).toEqual(['9,560.23', '1,234.00', '5,678']);
  });
});

describe('文件信息识别', () => {
  it('报告类型与语言', async () => {
    const { detectDocInfo } = await import('../src/extract');
    const pg = (...texts: string[]) => texts.map((text, i) => ({ page: i + 1, text }));
    expect(detectDocInfo(pg('中国石油天然气股份有限公司\n2025年第三季度报告'))).toEqual({ kind: 'quarterly', lang: 'zh' });
    expect(detectDocInfo(pg('贵州茅台酒股份有限公司\n2024年年度报告'))).toEqual({ kind: 'annual', lang: 'zh' });
    expect(detectDocInfo(pg('2025年半年度报告'))).toEqual({ kind: 'annual', lang: 'zh' });
    expect(detectDocInfo(pg('UNITED STATES SECURITIES AND EXCHANGE COMMISSION\nFORM 10-K\nAnnual report pursuant to'))).toEqual({ kind: 'annual', lang: 'en' });
    expect(detectDocInfo(pg('FORM 10-Q\nQuarterly report pursuant to Section 13'))).toEqual({ kind: 'quarterly', lang: 'en' });
    expect(detectDocInfo(pg('实验数据汇总表'))).toEqual({ kind: null, lang: 'zh' });
  });

  it('识别文字编码损坏的页面', async () => {
    const { isGarbledText } = await import('../src/extract');
    expect(isGarbledText('H;?D<EH9;I\x01?D<EHC7J?ED\x01H?IA\x017D:\x01I;9KH?JO\x01C7D7=;C;DJ\x01FH79J?9;I\x017D:\x019ECFB')).toBe(true);
    expect(isGarbledText('Oracle Corpora\x00on reported total revenues of 57,399 million for the fiscal year')).toBe(false);
    expect(isGarbledText('营业收入 1,234,567.89 元，同比增长 12.3%，归属于上市公司股东的净利润 98,765.43 元')).toBe(false);
  });
});
