/**
 * “你能骗过本福特定律吗？”小挑战：用户凭感觉编一串数字，判断它们更像
 * 真实数据（服从本福特定律）还是人编的数据（首位数字近似均匀分布）。
 *
 * 样本只有几十个时卡方检验的检出力很低，这里改用两个模型的似然比：
 *   LLR = Σ ln( P_benford(d) / (1/9) )
 * 在先验各半的假设下，P(像真实数据) = 1 / (1 + e^(−LLR))。
 */

import { expectedProportion, runTest, type TestResult } from './benford';
import { extractNumbers } from './extract';

export const CHALLENGE_MIN = 30;

export interface ChallengeResult {
  n: number;
  tooFew: boolean;
  /** 像真实数据的概率（0–1） */
  realProbability: number;
  caught: boolean;
  first: TestResult;
  /** 以 1 开头的比例 */
  onesShare: number;
  /** 相对本福特期望偏多最严重的首位数字 */
  favoriteDigit: number | null;
}

export function evaluateChallenge(text: string): ChallengeResult {
  const { numbers } = extractNumbers([{ page: 1, text }], {
    minValue: 1,
    excludePercent: true,
    excludeYears: false,
    excludeDates: false,
    amountsOnly: false,
    dedupe: false,
  });
  const sigs = numbers.map((x) => x.sig);
  const first = runTest('first', sigs);
  const n = first.n;

  let llr = 0;
  for (const row of first.rows) llr += row.count * Math.log(expectedProportion('first', row.digit) * 9);
  const realProbability = 1 / (1 + Math.exp(-llr));

  const over = first.rows.filter((r) => r.diff > 0).sort((a, b) => b.diff / b.expected - a.diff / a.expected);

  return {
    n,
    tooFew: n < CHALLENGE_MIN,
    realProbability,
    caught: realProbability < 0.5,
    first,
    onesShare: n ? first.rows[0].count / n : 0,
    favoriteDigit: over.length && over[0].digit !== 1 ? over[0].digit : null,
  };
}

/** 显示用的百分比，限制在 1%–99%，避免给人“绝对确定”的错觉 */
export function displayProbability(p: number): number {
  return Math.min(99, Math.max(1, Math.round(p * 100)));
}
