/**
 * 分享功能的纯逻辑：结果编码 / 解码、分享文案、社交平台链接。
 *
 * 分享链接只包含各数字的出现次数（统计结果），不包含 PDF 文件、具体金额或上下文。
 * 数据放在 URL 的 # 片段中，浏览器不会把它发送给服务器。
 */

import {
  digitRange,
  runTestFromCounts,
  overallVerdict,
  type Standard,
  type Benchmark,
  type DocInfo,
  type RiskLevel,
  type TestKind,
  type TestResult,
} from './benford';
import { t, fmtInt, joinList } from './i18n';

export type Results = Record<TestKind, TestResult>;

export interface SharedResult {
  title: string;
  results: Results;
  standard: Standard;
  doc?: DocInfo;
}

const VERSION = '1';
const MAX_TITLE = 60;
const MAX_COUNT = 10_000_000;

function encodeCounts(result: TestResult): string {
  // base36，0 写成空字符串，压缩链接长度
  return result.rows.map((r) => (r.count === 0 ? '' : r.count.toString(36))).join('.');
}

function decodeCounts(kind: TestKind, text: string): Map<number, number> | null {
  const digits = digitRange(kind);
  const parts = text.split('.');
  if (parts.length !== digits.length) return null;
  const counts = new Map<number, number>();
  for (let i = 0; i < digits.length; i++) {
    const p = parts[i];
    if (p !== '' && !/^[0-9a-z]{1,6}$/.test(p)) return null;
    const v = p === '' ? 0 : parseInt(p, 36);
    if (!Number.isFinite(v) || v < 0 || v > MAX_COUNT) return null;
    counts.set(digits[i], v);
  }
  return counts;
}

export function cleanTitle(title: string): string {
  // 去掉控制字符，限制长度；显示时仍需转义
  return title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_TITLE);
}

/** 生成 # 片段（不含 #） */
export function encodeShare(title: string, results: Results, standard: Standard = 'ledger', doc?: DocInfo): string {
  const params = new URLSearchParams();
  params.set('r', [VERSION, encodeCounts(results.first), encodeCounts(results.firstTwo)].join('_'));
  if (standard === 'report') {
    params.set('m', 'r');
    // 报告类型与语言决定对比的基准类别：q / a / x（未识别）+ z / e
    if (doc) params.set('c', (doc.kind ? doc.kind[0] : 'x') + (doc.lang === 'en' ? 'e' : 'z'));
  }
  const t = cleanTitle(title);
  if (t) params.set('t', t);
  return params.toString();
}

function decodeDoc(c: string | null): DocInfo | undefined {
  if (!c || !/^[qax][ze]$/.test(c)) return undefined;
  return { kind: c[0] === 'q' ? 'quarterly' : c[0] === 'a' ? 'annual' : null, lang: c[1] === 'e' ? 'en' : 'zh' };
}

/** 解析 # 片段；格式不对时返回 null */
export function decodeShare(hash: string): SharedResult | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const r = params.get('r');
  if (!r) return null;
  const [version, first, firstTwo, ...rest] = r.split('_');
  if (version !== VERSION || first === undefined || firstTwo === undefined || rest.length) return null;
  const firstCounts = decodeCounts('first', first);
  const ftCounts = decodeCounts('firstTwo', firstTwo);
  if (!firstCounts || !ftCounts) return null;

  // 前两位数字中隐含了第二位数字的次数
  const secondCounts = new Map<number, number>(digitRange('second').map((d) => [d, 0]));
  let ftTotal = 0;
  for (const [dd, c] of ftCounts) {
    secondCounts.set(dd % 10, (secondCounts.get(dd % 10) ?? 0) + c);
    ftTotal += c;
  }
  // 两位以上的数，其首位必然被计入首位检验；反之则数据被篡改
  for (let d = 1; d <= 9; d++) {
    let sub = 0;
    for (let k = 0; k <= 9; k++) sub += ftCounts.get(d * 10 + k) ?? 0;
    if (sub > (firstCounts.get(d) ?? 0)) return null;
  }
  if (ftTotal === 0) return null;

  return {
    title: cleanTitle(params.get('t') ?? ''),
    // 旧链接没有 m 参数，按当时的明细数据标准显示
    standard: params.get('m') === 'r' ? 'report' : 'ledger',
    doc: decodeDoc(params.get('c')),
    results: {
      first: runTestFromCounts('first', firstCounts),
      second: runTestFromCounts('second', secondCounts),
      firstTwo: runTestFromCounts('firstTwo', ftCounts),
    },
  };
}

// ---------------------------------------------------------------------------
// 文案

export function riskLabel(level: RiskLevel): string {
  return t(`risk.${level}`);
}

export function disclaimer(): string {
  return t('disclaimer');
}

/** 显著偏多的前两位数字组合 */
export function topSpikes(results: Results, limit = 3): number[] {
  return results.firstTwo.rows
    .filter((r) => r.significance === 2 && r.diff > 0)
    .sort((a, b) => b.z - a.z)
    .slice(0, limit)
    .map((r) => r.digit);
}

export function shareText(
  title: string,
  results: Results,
  url: string,
  standard: Standard = 'ledger',
  benchmark?: Benchmark,
  doc?: DocInfo,
): string {
  const v = overallVerdict(results, standard, benchmark, doc);
  const clean = cleanTitle(title);
  const subject = clean ? t('share.subject', { t: clean }) : t('share.subjectDefault');
  let body: string;
  const icon = { insufficient: 'ℹ️', low: '✅', medium: '🔎', high: '⚠️' }[v.level];
  if (v.percentiles && v.level !== 'insufficient') {
    // 财务报告标准：直接使用与基准对比的结论
    body = `${icon} ${v.title}`;
  } else switch (v.level) {
    case 'high': {
      const spikes = topSpikes(results);
      body = t('share.high', { spikes: spikes.length ? t('share.highSpikes', { list: joinList(spikes) }) : '' });
      break;
    }
    case 'medium':
      body = t('share.medium');
      break;
    case 'low':
      body = t('share.low');
      break;
    default:
      body = t('share.insufficient');
  }
  return t('share.text', {
    subject,
    n: fmtInt(results.first.n),
    body,
    mad: results.first.mad.toFixed(4),
    disclaimer: disclaimer(),
    url,
  });
}

export interface ChallengeOutcome {
  n: number;
  caught: boolean;
}

export function challengeShareText(o: ChallengeOutcome, url: string): string {
  const verdict = t(o.caught ? 'challenge.share.caught' : 'challenge.share.passed');
  return t('challenge.share.text', { n: o.n, verdict, url });
}

// ---------------------------------------------------------------------------
// 社交平台

export interface SocialLink {
  id: string;
  label: string;
  href: string;
}

export function socialLinks(text: string, url: string, title: string): SocialLink[] {
  const e = encodeURIComponent;
  const textOnly = text.replace(url, '').trim();
  return [
    { id: 'weibo', label: t('social.weibo'), href: `https://service.weibo.com/share/share.php?url=${e(url)}&title=${e(textOnly)}` },
    { id: 'x', label: 'X', href: `https://twitter.com/intent/tweet?text=${e(textOnly)}&url=${e(url)}` },
    { id: 'linkedin', label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${e(url)}` },
    { id: 'telegram', label: 'Telegram', href: `https://t.me/share/url?url=${e(url)}&text=${e(textOnly)}` },
    { id: 'email', label: t('social.email'), href: `mailto:?subject=${e(title)}&body=${e(text)}` },
  ];
}
