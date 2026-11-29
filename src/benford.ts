/**
 * 本福特定律（Benford's Law）统计核心。
 *
 * 包含三种数字检验（首位、第二位、前两位）、卡方检验、K-S 检验、
 * 逐位 Z 检验以及 Nigrini 的 MAD（平均绝对偏差）符合度分级。
 * 本模块是纯函数，不依赖浏览器环境，便于测试。
 */

import { t, fmtInt, joinList } from './i18n';

export type TestKind = 'first' | 'second' | 'firstTwo';

/** 检验名称（随界面语言变化） */
export function testLabel(kind: TestKind): string {
  return t(`test.${kind}`);
}

/** 各检验的数字取值范围 */
export function digitRange(kind: TestKind): number[] {
  if (kind === 'first') return range(1, 9);
  if (kind === 'second') return range(0, 9);
  return range(10, 99);
}

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

/** 本福特定律给出的期望比例 */
export function expectedProportion(kind: TestKind, d: number): number {
  if (kind === 'first' || kind === 'firstTwo') return Math.log10(1 + 1 / d);
  // 第二位数字：对所有可能的首位数字求和
  let p = 0;
  for (let k = 1; k <= 9; k++) p += Math.log10(1 + 1 / (10 * k + d));
  return p;
}

/**
 * 从数字字符串中取出“有效数字串”：去掉符号、分隔符、小数点和前导零。
 * 例如 "(1,234.50)" -> "123450"，"0.0045" -> "45"。
 * 基于字符串而非浮点数运算，避免精度误差。
 */
export function significantDigits(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits.replace(/^0+/, '');
}

/** 取某个检验对应的数字；不适用时返回 null（例如一位数没有第二位数字） */
export function digitFor(kind: TestKind, sig: string): number | null {
  if (sig.length === 0) return null;
  if (kind === 'first') return Number(sig[0]);
  if (sig.length < 2) return null;
  if (kind === 'second') return Number(sig[1]);
  return Number(sig.slice(0, 2));
}

export type Conformity = 'close' | 'acceptable' | 'marginal' | 'nonconformity';

export function conformityLabel(c: Conformity): string {
  return t(`conf.${c}`);
}

/** Nigrini (2012) 的 MAD 阈值：[高度符合上限, 可接受上限, 勉强符合上限] */
export const MAD_THRESHOLDS: Record<TestKind, [number, number, number]> = {
  first: [0.006, 0.012, 0.015],
  second: [0.008, 0.01, 0.012],
  firstTwo: [0.0012, 0.0018, 0.0022],
};

export function classifyMad(kind: TestKind, mad: number): Conformity {
  const [a, b, c] = MAD_THRESHOLDS[kind];
  if (mad <= a) return 'close';
  if (mad <= b) return 'acceptable';
  if (mad <= c) return 'marginal';
  return 'nonconformity';
}

export interface DigitRow {
  digit: number;
  count: number;
  actual: number; // 实际比例
  expected: number; // 本福特期望比例
  diff: number; // actual - expected
  z: number; // 带连续性校正的 Z 统计量
  /** 0 = 不显著, 1 = 5% 水平显著 (z>1.96), 2 = 1% 水平显著 (z>2.576) */
  significance: 0 | 1 | 2;
}

export interface TestResult {
  kind: TestKind;
  n: number;
  rows: DigitRow[];
  chiSquare: number;
  df: number;
  pValue: number;
  mad: number;
  conformity: Conformity;
  /**
   * 数据完全服从本福特定律时，仅因抽样随机波动就会产生的 MAD 期望值。
   * Nigrini 的阈值针对大样本；样本量较小时（尤其前两位检验有 90 个格子），
   * 随机波动本身就可能超过阈值，需要结合此值与卡方 p 值判断。
   */
  expectedMad: number;
  /** MAD 超过阈值且卡方检验在 1% 水平上显著：偏离不能用随机波动解释 */
  significantDeviation: boolean;
  ks: number; // K-S 统计量 D
  ksCritical: number; // 5% 显著性临界值
}

export const Z_CRIT_5 = 1.96;
export const Z_CRIT_1 = 2.576;

/** 逐位 Z 检验（Nigrini 公式，含连续性校正） */
export function zStatistic(actual: number, expected: number, n: number): number {
  if (n === 0) return 0;
  const absDiff = Math.abs(actual - expected);
  const correction = 1 / (2 * n);
  const numerator = correction < absDiff ? absDiff - correction : absDiff;
  return numerator / Math.sqrt((expected * (1 - expected)) / n);
}

export function countDigits(kind: TestKind, sigDigits: string[]): Map<number, number> {
  const counts = new Map<number, number>(digitRange(kind).map((d) => [d, 0]));
  for (const s of sigDigits) {
    const d = digitFor(kind, s);
    if (d !== null) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return counts;
}

export function runTest(kind: TestKind, sigDigits: string[]): TestResult {
  return runTestFromCounts(kind, countDigits(kind, sigDigits));
}

/** 根据各数字的出现次数计算检验结果（分享链接只携带次数，用它重建结果） */
export function runTestFromCounts(kind: TestKind, counts: Map<number, number>): TestResult {
  const digits = digitRange(kind);
  let n = 0;
  for (const d of digits) n += counts.get(d) ?? 0;

  let chiSquare = 0;
  let madSum = 0;
  let cumA = 0;
  let cumE = 0;
  let ks = 0;
  const rows: DigitRow[] = digits.map((digit) => {
    const count = counts.get(digit) ?? 0;
    const expected = expectedProportion(kind, digit);
    const actual = n > 0 ? count / n : 0;
    const diff = actual - expected;
    const z = zStatistic(actual, expected, n);
    const expCount = expected * n;
    if (expCount > 0) chiSquare += (count - expCount) ** 2 / expCount;
    madSum += Math.abs(diff);
    cumA += actual;
    cumE += expected;
    ks = Math.max(ks, Math.abs(cumA - cumE));
    const significance: 0 | 1 | 2 = z > Z_CRIT_1 ? 2 : z > Z_CRIT_5 ? 1 : 0;
    return { digit, count, actual, expected, diff, z, significance };
  });

  const df = digits.length - 1;
  const mad = madSum / digits.length;
  const pValue = n > 0 ? chiSquarePValue(chiSquare, df) : 1;
  const conformity = classifyMad(kind, mad);
  return {
    kind,
    n,
    rows,
    chiSquare,
    df,
    pValue,
    mad,
    conformity,
    expectedMad: expectedMadUnderNull(kind, n),
    significantDeviation: pValue < 0.01,
    ks,
    ksCritical: n > 0 ? 1.36 / Math.sqrt(n) : 0,
  };
}

/**
 * 服从本福特定律时 MAD 的近似期望：每个格子的偏差近似正态 N(0, p(1-p)/n)，
 * 其绝对值的期望为 sqrt(2/π)·σ。
 */
export function expectedMadUnderNull(kind: TestKind, n: number): number {
  if (n <= 0) return 0;
  const digits = digitRange(kind);
  let sum = 0;
  for (const d of digits) {
    const p = expectedProportion(kind, d);
    sum += Math.sqrt((2 / Math.PI) * ((p * (1 - p)) / n));
  }
  return sum / digits.length;
}

// ---------------------------------------------------------------------------
// 卡方分布 p 值：Q(df/2, x/2)，用正则化不完全伽马函数计算

export function chiSquarePValue(x: number, df: number): number {
  if (x <= 0) return 1;
  return gammaQ(df / 2, x / 2);
}

function lnGamma(z: number): number {
  // Lanczos 近似 (g=7, n=9)
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let a = c[0];
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** 正则化上不完全伽马函数 Q(a, x) */
export function gammaQ(a: number, x: number): number {
  if (x < 0 || a <= 0) return NaN;
  if (x === 0) return 1;
  if (x < a + 1) return 1 - gammaPSeries(a, x);
  return gammaQContinuedFraction(a, x);
}

function gammaPSeries(a: number, x: number): number {
  let sum = 1 / a;
  let del = sum;
  let ap = a;
  for (let i = 0; i < 1000; i++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
}

function gammaQContinuedFraction(a: number, x: number): number {
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}

// ---------------------------------------------------------------------------
// 综合结论

export type RiskLevel = 'insufficient' | 'low' | 'medium' | 'high';

export interface Verdict {
  level: RiskLevel;
  title: string;
  points: string[];
}

export const MIN_SAMPLE = 100;
export const GOOD_SAMPLE = 500;

/**
 * 综合三项检验给出结论。以 MAD 为主要依据（Nigrini 推荐：样本量大时
 * 卡方检验过于敏感，几乎总会“显著”），卡方与 Z 检验作为辅助信息。
 */
export function overallVerdict(results: Record<TestKind, TestResult>): Verdict {
  const first = results.first;
  const firstTwo = results.firstTwo;
  const second = results.second;
  const points: string[] = [];

  if (first.n < MIN_SAMPLE) {
    return {
      level: 'insufficient',
      title: t('verdict.insufficient.title'),
      points: [
        t('verdict.insufficient.p1', { n: first.n, min: MIN_SAMPLE, good: GOOD_SAMPLE }),
        t('verdict.insufficient.p2'),
      ],
    };
  }

  // MAD 超阈值但卡方不显著时，偏离可以用抽样随机波动解释，不据此升级风险
  const score = (r: TestResult) => {
    const s = r.conformity === 'close' ? 0 : r.conformity === 'acceptable' ? 1 : r.conformity === 'marginal' ? 2 : 3;
    return r.significantDeviation ? s : Math.min(s, 1);
  };
  const worst = Math.max(score(first), score(firstTwo));
  const secondBad = second.n >= MIN_SAMPLE && score(second) === 3;

  let level: RiskLevel;
  if (worst >= 3) level = 'high';
  else if (worst === 2 || secondBad) level = 'medium';
  else level = 'low';

  for (const r of [first, second, firstTwo]) {
    if (r.n === 0) continue;
    let line = t('verdict.testLine', {
      test: testLabel(r.kind),
      mad: r.mad.toFixed(4),
      conf: conformityLabel(r.conformity),
      n: fmtInt(r.n),
    });
    if ((r.conformity === 'marginal' || r.conformity === 'nonconformity') && !r.significantDeviation) {
      line += t('verdict.noise', { p: r.pValue.toFixed(2), exp: r.expectedMad.toFixed(4) });
    }
    points.push(line + t('verdict.end'));
  }

  const spikes = firstTwo.rows
    .filter((r) => r.significance === 2 && r.diff > 0)
    .sort((a, b) => b.z - a.z)
    .slice(0, 5);
  if (spikes.length > 0) {
    const list = joinList(
      spikes.map((s) =>
        t('verdict.spikeItem', {
          d: s.digit,
          a: `${(s.actual * 100).toFixed(2)}%`,
          e: `${(s.expected * 100).toFixed(2)}%`,
        }),
      ),
    );
    points.push(t('verdict.spikes', { list }));
  }

  if (first.n < GOOD_SAMPLE) {
    points.push(t('verdict.smallSample', { n: fmtInt(first.n), good: GOOD_SAMPLE }));
  }

  const title = t(level === 'high' ? 'verdict.high' : level === 'medium' ? 'verdict.medium' : 'verdict.low');

  return { level, title, points };
}
