import { describe, it, expect } from 'vitest';
import { runTest } from '../src/benford';
import {
  encodeShare,
  decodeShare,
  shareText,
  challengeShareText,
  socialLinks,
  cleanTitle,
  disclaimer,
  type Results,
} from '../src/share';
import { evaluateChallenge, displayProbability } from '../src/challenge';
import { extractNumbers } from '../src/extract';
import { generateDemo } from '../src/demo';

function resultsFor(kind: 'natural' | 'fabricated'): Results {
  const sigs = extractNumbers(generateDemo(kind)).numbers.map((n) => n.sig);
  return { first: runTest('first', sigs), second: runTest('second', sigs), firstTwo: runTest('firstTwo', sigs) };
}

describe('分享链接编码', () => {
  it('编码后解码，三项检验结果完全一致（第二位由前两位推出）', () => {
    const original = resultsFor('fabricated');
    const hash = encodeShare('某公司 2024 年报', original);
    const decoded = decodeShare(`#${hash}`)!;
    expect(decoded.title).toBe('某公司 2024 年报');
    for (const kind of ['first', 'second', 'firstTwo'] as const) {
      expect(decoded.results[kind].rows.map((r) => r.count)).toEqual(original[kind].rows.map((r) => r.count));
      expect(decoded.results[kind].mad).toBeCloseTo(original[kind].mad, 12);
    }
  });

  it('包含一位数（只计入首位检验）时也能正确往返', () => {
    const sigs = ['5', '7', '12', '345', '1', '98', ...Array(200).fill('123')];
    const r: Results = { first: runTest('first', sigs), second: runTest('second', sigs), firstTwo: runTest('firstTwo', sigs) };
    const d = decodeShare(encodeShare('', r))!;
    expect(d.results.first.n).toBe(r.first.n);
    expect(d.results.second.rows.map((x) => x.count)).toEqual(r.second.rows.map((x) => x.count));
  });

  it('检测标准随链接传递；旧链接按明细数据标准', () => {
    const r = resultsFor('natural');
    expect(decodeShare(encodeShare('x', r, 'report'))!.standard).toBe('report');
    expect(decodeShare(encodeShare('x', r, 'ledger'))!.standard).toBe('ledger');
    expect(decodeShare(encodeShare('x', r).replace('&m=r', ''))!.standard).toBe('ledger');
  });

  it('报告类型与语言随链接传递', () => {
    const r = resultsFor('natural');
    expect(decodeShare(encodeShare('x', r, 'report', { kind: 'quarterly', lang: 'zh' }))!.doc).toEqual({ kind: 'quarterly', lang: 'zh' });
    expect(decodeShare(encodeShare('x', r, 'report', { kind: null, lang: 'en' }))!.doc).toEqual({ kind: null, lang: 'en' });
    expect(decodeShare(encodeShare('x', r, 'report'))!.doc).toBeUndefined();
    expect(decodeShare(encodeShare('x', r, 'report') + '&c=zz')!.doc).toBeUndefined();
  });

  it('链接很短，只含统计数据', () => {
    const hash = encodeShare('标题', resultsFor('natural'));
    expect(hash.length).toBeLessThan(600);
    expect(hash).not.toMatch(/,\d{3}/); // 不包含任何具体金额
  });

  it('拒绝格式错误或被篡改的链接', () => {
    expect(decodeShare('')).toBeNull();
    expect(decodeShare('#what')).toBeNull();
    expect(decodeShare('#r=2_1_2')).toBeNull();
    expect(decodeShare('#r=1_a.b.c_d')).toBeNull();
    expect(decodeShare(`#r=1_${'zzzzzzz.'.repeat(8)}zzzzzzz_${'.'.repeat(89)}`)).toBeNull();
    // 前两位数字的次数超过了首位数字的次数：不可能出现
    const bad = `#r=1_1........_${['9', ...Array(89).fill('')].join('.')}`;
    expect(decodeShare(bad)).toBeNull();
  });

  it('标题去掉控制字符并截断，HTML 由界面负责转义', () => {
    expect(cleanTitle('  a\u0000b\nc  ')).toBe('abc');
    expect(cleanTitle('x'.repeat(100))).toHaveLength(60);
    const r = resultsFor('natural');
    const d = decodeShare(encodeShare('<img src=x onerror=alert(1)>', r))!;
    expect(d.title).toBe('<img src=x onerror=alert(1)>'); // 原样保留，渲染时用 textContent / escapeHtml
  });
});

describe('分享文案', () => {
  it('明显偏离的文案包含偏多的数字组合和说明', () => {
    const text = shareText('示例', resultsFor('fabricated'), 'https://x.test/#r=1');
    expect(text).toContain('《示例》');
    expect(text).toContain('⚠️');
    expect(text).not.toMatch(/造假|舞弊|可疑/);
    expect(text).toContain(disclaimer());
    expect(text).toContain('https://x.test/#r=1');
  });

  it('符合时的文案', () => {
    const text = shareText('', resultsFor('natural'), 'https://x.test/');
    expect(text).toContain('一份文件');
    expect(text).toContain('✅');
  });

  it('挑战文案', () => {
    expect(challengeShareText({ n: 40, caught: true }, 'u')).toContain('差得有点远');
    expect(challengeShareText({ n: 40, caught: false }, 'u')).toContain('很接近');
  });

  it('社交链接正确编码', () => {
    const links = socialLinks('测试 & 文案 https://x.test/#r=1', 'https://x.test/#r=1', '标题');
    const weibo = links.find((l) => l.id === 'weibo')!;
    expect(weibo.href).toContain(encodeURIComponent('https://x.test/#r=1'));
    expect(weibo.href).not.toContain(' ');
    expect(links.map((l) => l.id)).toEqual(['weibo', 'x', 'linkedin', 'telegram', 'email']);
  });
});

describe('小挑战', () => {
  it('首位数字均匀的“人编数字”会被识破', () => {
    const typed = Array.from({ length: 45 }, (_, i) => `${(i % 9) + 1}${(i * 37) % 1000},${(i * 71) % 1000}`.padEnd(5, '3'));
    const r = evaluateChallenge(typed.join(' '));
    expect(r.n).toBe(45);
    expect(r.caught).toBe(true);
    expect(r.realProbability).toBeLessThan(0.1);
  });

  it('服从本福特定律的数字能“骗过”', () => {
    const nums: string[] = [];
    let v = 1n;
    for (let i = 0; i < 60; i++) {
      nums.push((v * 7n).toString());
      v *= 2n;
    }
    const r = evaluateChallenge(nums.join('\n'));
    expect(r.caught).toBe(false);
  });

  it('数字太少时提示', () => {
    expect(evaluateChallenge('123 456 789').tooFew).toBe(true);
  });

  it('显示概率限制在 1%–99%', () => {
    expect(displayProbability(0)).toBe(1);
    expect(displayProbability(1)).toBe(99);
    expect(displayProbability(0.5)).toBe(50);
  });
});
