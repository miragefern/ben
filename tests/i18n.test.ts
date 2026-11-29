import { describe, it, expect, afterEach } from 'vitest';
import { ALL_DICTS, setLang, t, fmtInt, joinList, detectLang } from '../src/i18n';
import { runTest, overallVerdict } from '../src/benford';
import { extractNumbers, DEFAULT_OPTIONS, excludeLabel } from '../src/extract';
import { shareText, challengeShareText, disclaimer } from '../src/share';
import { generateDemo } from '../src/demo';

afterEach(() => setLang('zh'));

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('字典', () => {
  it('中英文的键完全一致、没有空值、占位符一致', () => {
    const zhKeys = Object.keys(ALL_DICTS.zh).sort();
    expect(Object.keys(ALL_DICTS.en).sort()).toEqual(zhKeys);
    for (const k of zhKeys as (keyof typeof ALL_DICTS.zh)[]) {
      expect(ALL_DICTS.zh[k].trim(), k).not.toBe('');
      expect(ALL_DICTS.en[k].trim(), k).not.toBe('');
      expect(placeholders(ALL_DICTS.en[k]), k).toEqual(placeholders(ALL_DICTS.zh[k]));
    }
  });

  it('英文文案中不残留中文', () => {
    for (const [k, v] of Object.entries(ALL_DICTS.en)) {
      // 少数键本身就是给中文用户看的（无）；英文值里不应出现汉字
      expect(/[\u4e00-\u9fff]/.test(v), k).toBe(false);
    }
  });

  it('插值、数字与列表格式', () => {
    setLang('en');
    expect(t('numbers.more', { n: 5 })).toBe('Show more (5 remaining)');
    expect(fmtInt(1234567)).toBe('1,234,567');
    expect(joinList([74, 77])).toBe('74, 77');
    setLang('zh');
    expect(joinList([74, 77])).toBe('74、77');
  });

  it('根据 <html lang> 判断语言', () => {
    expect(detectLang('en')).toBe('en');
    expect(detectLang('en-US')).toBe('en');
    expect(detectLang('zh-CN')).toBe('zh');
    expect(detectLang('')).toBe('zh');
  });
});

describe('英文界面下的结论与分享文案', () => {
  it('综合结论、排除原因、分享文案都是英文', () => {
    setLang('en');
    const sigs = extractNumbers(generateDemo('fabricated')).numbers.map((n) => n.sig);
    const results = { first: runTest('first', sigs), second: runTest('second', sigs), firstTwo: runTest('firstTwo', sigs) };
    const v = overallVerdict(results);
    expect(v.title).toMatch(/Benford's Law/);
    expect(v.points.join(' ')).toMatch(/First-digit test: MAD = /);
    expect(excludeLabel('percent')).toBe('Percentages');
    const text = shareText('Example Corp', results, 'https://x.test/en/#r=1');
    expect(text).toContain('“Example Corp”');
    expect(text).toContain(disclaimer());
    expect(text).not.toMatch(/[\u4e00-\u9fff]/);
    expect(challengeShareText({ n: 40, caught: true }, 'u')).toContain('saw right through');
  });
});

describe('英文财报的数字提取', () => {
  const raws = (text: string) =>
    extractNumbers([{ page: 1, text }], DEFAULT_OPTIONS).numbers.map((n) => n.raw);

  it('排除英文日期', () => {
    expect(raws('As at December 31, 2024 revenue was 12,345 and on 30 June 2023 it was 23,456')).toEqual([
      '12,345',
      '23,456',
    ]);
    expect(raws('For the year ended Dec. 31 2024 cash 4,567; March 2024 total 7,890')).toEqual(['4,567', '7,890']);
  });

  it('月份缩写后紧跟金额时不误判为日期', () => {
    expect(raws('Mar 1,234,567')).toEqual(['1,234,567']);
  });

  it('排除页码、附注、期限与英文百分比', () => {
    expect(raws('Page 12 Note 15 see Section 23 for the 12 months; margin 35.5 percent; amount 9,876')).toEqual([
      '9,876',
    ]);
  });

  it('英文示例数据可正常分析', () => {
    setLang('en');
    const r = extractNumbers(generateDemo('natural'));
    expect(r.numbers.length).toBeGreaterThan(1000);
    expect(r.numbers[0].context).toMatch(/[A-Za-z]/);
  });
});
