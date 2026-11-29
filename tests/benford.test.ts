import { describe, it, expect } from 'vitest';
import {
  expectedProportion,
  digitRange,
  significantDigits,
  digitFor,
  runTest,
  chiSquarePValue,
  classifyMad,
  overallVerdict,
  zStatistic,
} from '../src/benford';

describe('期望分布', () => {
  it('各检验的期望比例之和为 1', () => {
    for (const kind of ['first', 'second', 'firstTwo'] as const) {
      const sum = digitRange(kind).reduce((s, d) => s + expectedProportion(kind, d), 0);
      expect(sum).toBeCloseTo(1, 10);
    }
  });

  it('首位数字的经典数值', () => {
    expect(expectedProportion('first', 1)).toBeCloseTo(0.30103, 5);
    expect(expectedProportion('first', 9)).toBeCloseTo(0.04576, 5);
  });

  it('第二位数字的经典数值', () => {
    expect(expectedProportion('second', 0)).toBeCloseTo(0.11968, 5);
    expect(expectedProportion('second', 9)).toBeCloseTo(0.08500, 5);
  });
});

describe('有效数字', () => {
  it('去掉符号、分隔符和前导零', () => {
    expect(significantDigits('(1,234.50)')).toBe('123450');
    expect(significantDigits('0.0045')).toBe('45');
    expect(significantDigits('-700')).toBe('700');
  });

  it('按检验类型取数字', () => {
    expect(digitFor('first', '123')).toBe(1);
    expect(digitFor('second', '123')).toBe(2);
    expect(digitFor('firstTwo', '123')).toBe(12);
    expect(digitFor('second', '5')).toBeNull();
    expect(digitFor('firstTwo', '5')).toBeNull();
  });
});

describe('统计检验', () => {
  it('卡方 p 值与查表值一致', () => {
    // df=8 时 15.507 对应 p=0.05，20.090 对应 p=0.01
    expect(chiSquarePValue(15.507, 8)).toBeCloseTo(0.05, 3);
    expect(chiSquarePValue(20.09, 8)).toBeCloseTo(0.01, 3);
    // df=89 时 112.022 对应 p=0.05
    expect(chiSquarePValue(112.022, 89)).toBeCloseTo(0.05, 3);
    expect(chiSquarePValue(0, 8)).toBe(1);
  });

  it('Z 统计量含连续性校正', () => {
    // 与手工计算一致：(|0.35-0.30103| - 1/2000) / sqrt(0.30103*0.69897/1000)
    const expected = (Math.abs(0.35 - 0.30103) - 1 / 2000) / Math.sqrt((0.30103 * 0.69897) / 1000);
    expect(zStatistic(0.35, 0.30103, 1000)).toBeCloseTo(expected, 3);
  });

  it('MAD 分级', () => {
    expect(classifyMad('first', 0.004)).toBe('close');
    expect(classifyMad('first', 0.01)).toBe('acceptable');
    expect(classifyMad('first', 0.014)).toBe('marginal');
    expect(classifyMad('first', 0.03)).toBe('nonconformity');
  });

  it('服从本福特定律的数据（2 的幂）高度符合', () => {
    const sigs: string[] = [];
    let v = 1n;
    for (let i = 0; i < 3000; i++) {
      sigs.push(v.toString());
      v *= 2n;
    }
    const r = runTest('first', sigs);
    expect(r.n).toBe(3000);
    expect(r.conformity).toBe('close');
    expect(r.pValue).toBeGreaterThan(0.05);
  });

  it('首位数字均匀分布的数据被判为不符合', () => {
    const sigs: string[] = [];
    for (let i = 0; i < 2700; i++) sigs.push(`${(i % 9) + 1}${i % 10}${(i * 7) % 10}`);
    const results = {
      first: runTest('first', sigs),
      second: runTest('second', sigs),
      firstTwo: runTest('firstTwo', sigs),
    };
    expect(results.first.conformity).toBe('nonconformity');
    expect(results.first.pValue).toBeLessThan(0.001);
    expect(overallVerdict(results).level).toBe('high');
  });

  it('样本不足时给出提示而非结论', () => {
    const sigs = ['123', '456', '789'];
    const results = {
      first: runTest('first', sigs),
      second: runTest('second', sigs),
      firstTwo: runTest('firstTwo', sigs),
    };
    expect(overallVerdict(results).level).toBe('insufficient');
  });
});

describe('小样本下的随机波动', () => {
  it('期望 MAD 随样本量增大而减小', () => {
    const a = runTest('firstTwo', Array(1000).fill('12'));
    const b = runTest('firstTwo', Array(100000).fill('12'));
    expect(a.expectedMad).toBeGreaterThan(b.expectedMad * 9);
  });

  it('服从本福特的中等样本不会因前两位 MAD 超阈值被判高风险', () => {
    // 1350 个 3 的幂：前两位 MAD 可能贴近阈值，但卡方不显著
    const sigs: string[] = [];
    let v = 1n;
    for (let i = 0; i < 1350; i++) {
      sigs.push(v.toString());
      v *= 3n;
    }
    const results = {
      first: runTest('first', sigs),
      second: runTest('second', sigs),
      firstTwo: runTest('firstTwo', sigs),
    };
    expect(results.firstTwo.significantDeviation).toBe(false);
    expect(overallVerdict(results).level).toBe('low');
  });
});
