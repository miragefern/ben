/**
 * 从文本中提取适合做本福特检验的数字。
 *
 * 财报里混有大量“不是金额”的数字：年份、日期、页码、附注编号、百分比、
 * 股票代码等。它们不服从本福特定律，会污染检验结果，所以需要过滤。
 * 每一种过滤都会记录原因，方便用户核对。
 */

import { significantDigits } from './benford';
import { t } from './i18n';

export interface PageText {
  /** 页码 / 行号 / 段落序号 / 表格行号，用于范围筛选 */
  page: number;
  text: string;
  /** 显示用的位置（如 "Sheet1!B5"、"表 2 第 5 行"），缺省时显示 page */
  label?: string;
  /** 预先给定的上下文（如表格整行，目标单元格用【】标出），缺省时从 text 截取 */
  context?: string;
  /** 整个单元都不参与检验时的原因（如识别出的序号列） */
  exclude?: ExcludeReason;
}

export interface ExtractOptions {
  /** 绝对值小于该值的数字被排除（默认 10，排除附注编号、序号等） */
  minValue: number;
  excludePercent: boolean;
  excludeYears: boolean;
  excludeDates: boolean;
  /** 仅保留带千分位分隔符或小数点的数字（财务报表金额通常如此） */
  amountsOnly: boolean;
  /** 相同数值只统计一次（报表中同一数字常在多处重复出现） */
  dedupe: boolean;
  pageFrom?: number;
  pageTo?: number;
}

export const DEFAULT_OPTIONS: ExtractOptions = {
  minValue: 10,
  excludePercent: true,
  excludeYears: true,
  excludeDates: true,
  amountsOnly: false,
  // 报告类文件中同一数字常在多处重复出现（主要指标、报表、附注、本期与年初至今等），
  // 重复计数违背本福特检验“观测相互独立”的前提，默认只计一次（表格明细数据由界面改为不去重）
  dedupe: true,
};

export interface ExtractedNumber {
  raw: string; // 原文中的写法，如 "1,234.56"
  value: number; // 绝对值
  sig: string; // 有效数字串，如 "123456"
  page: number;
  loc: string; // 显示用的位置
  context: string; // 前后文，便于定位
}

export type ExcludeReason =
  | 'percent'
  | 'year'
  | 'date'
  | 'small'
  | 'notAmount'
  | 'code'
  | 'ordinal'
  | 'url'
  | 'duplicate';

export function excludeLabel(reason: ExcludeReason): string {
  return t(`ex.${reason}`);
}

export interface ExtractResult {
  numbers: ExtractedNumber[];
  /** 去重之前的全部数字（用于重复数值分析） */
  all: ExtractedNumber[];
  excluded: Record<ExcludeReason, number>;
  totalCandidates: number;
}

// 日期与时间：这些片段在匹配数字前会被整体屏蔽
const MONTHS =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

const DATE_PATTERNS: RegExp[] = [
  /\d{4}\s*年\s*(?:\d{1,2}\s*月\s*(?:\d{1,2}\s*日)?)?(?:度)?/g,
  /\d{1,2}\s*月\s*\d{1,2}\s*日/g,
  /\d{1,2}\s*月份?/g,
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
  /\b(?:FY|Q[1-4]|H[12])\s?\d{2,4}\b/gi,
  // 英文日期：December 31, 2024 / Dec. 31 2024 / 31 December 2024 / March 2024
  // （日期后紧跟 ,ddd 时是金额而不是日期，如 Mar 1,234,567）
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?!,\\d{3}\\b)(?:,?\\s*\\d{4})?\\b`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?(?:,?\\s*\\d{4})?\\b`, 'gi'),
  new RegExp(`\\b(?:${MONTHS})\\.?,?\\s+\\d{4}\\b`, 'gi'),
];

// 数字：带千分位的写法或普通写法，可带小数
const NUMBER_RE = /(?<![\d.,])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d])/g;

const CURRENCY_PREFIX = /(?:RMB|CNY|USD|HKD|EUR|GBP|JPY|SGD)$/;
const UNIT_SUFFIX = /^(?:k|m|mn|bn|b|million|billion|thousand)(?![a-z])/i;
// 附注引用：附注 15、附注五、15、附注七(23)、注释 8，以及表格附注栏中的“七、15”
// 只匹配同一行内的空白：行末的金额后面紧跟下一行开头的词（如 Employee…、年度…）不能算作单位
const ORDINAL_BEFORE =
  /(?:第|#|(?:附注|注释)[一二三四五六七八九十]*\s*[、.．,，]?\s*[（(]?|(?:^|[^一二三四五六七八九十])[一二三四五六七八九十]{1,3}、|\b(?:page|p\.|pp\.|note|notes|item|section|chapter|part|no\.))[ \t　]*$/i;
// 后面跟着“、”且不是金额列表（15、应收账款 是附注标题序号；1,234、5,678 是金额列表）
const ORDINAL_AFTER =
  /^[ \t　]*(?:页|章|节|条|项|款|号|名|届|次|期|季度|个月|天|日|周|年|、(?!\s*\d)|(?:months?|years?|weeks?|days?|employees?|times)\b)/i;
const PERCENT_AFTER = /^[ \t　]*(?:%|‰|个百分点|百分点|bps?\b|per\s?cent\b|percentage points?\b)/i;

/** 统一全角字符与特殊负号，方便后续正则处理 */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/[−‒–—]/g, '-');
}

const URL_PATTERNS: RegExp[] = [
  /\b(?:https?|ftp):\/\/[^\s<>"'）)\]】，。]+/gi,
  /\bwww\.[^\s<>"'）)\]】，。]+/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
];

function maskUrls(text: string): string {
  let masked = text;
  for (const re of URL_PATTERNS) masked = masked.replace(re, (m) => ' '.repeat(m.length));
  return masked;
}

function maskDates(text: string): string {
  let masked = text;
  for (const re of DATE_PATTERNS) {
    masked = masked.replace(re, (m) => ' '.repeat(m.length));
  }
  return masked;
}

function contextAround(text: string, start: number, end: number): string {
  const before = text.slice(Math.max(0, start - 24), start);
  const after = text.slice(end, end + 24);
  return `${before}【${text.slice(start, end)}】${after}`.replace(/\s+/g, ' ').trim();
}

export function extractNumbers(pages: PageText[], opts: ExtractOptions = DEFAULT_OPTIONS): ExtractResult {
  const excluded: Record<ExcludeReason, number> = {
    percent: 0,
    year: 0,
    date: 0,
    small: 0,
    notAmount: 0,
    code: 0,
    ordinal: 0,
    url: 0,
    duplicate: 0,
  };
  const numbers: ExtractedNumber[] = [];
  const all: ExtractedNumber[] = [];
  const seen = new Set<string>();
  let totalCandidates = 0;

  for (const unit of pages) {
    const { page, text: rawText } = unit;
    if (opts.pageFrom !== undefined && page < opts.pageFrom) continue;
    if (opts.pageTo !== undefined && page > opts.pageTo) continue;
    if (unit.exclude) {
      const n = [...normalizeText(rawText).matchAll(NUMBER_RE)].length;
      excluded[unit.exclude] += n;
      totalCandidates += n;
      continue;
    }

    const text = normalizeText(rawText);
    let scanText = text;

    // 统计某一步屏蔽掉的数字个数
    const countMasked = (before: string, after: string, reason: ExcludeReason) => {
      for (const m of before.matchAll(NUMBER_RE)) {
        const idx = m.index ?? 0;
        if (after.slice(idx, idx + m[0].length).trim() === '') {
          excluded[reason]++;
          totalCandidates++;
        }
      }
    };

    // 网址和邮箱中的数字（如 …/2024/123456.pdf、ir2024@corp.com）一律不是数据
    scanText = maskUrls(text);
    countMasked(text, scanText, 'url');

    if (opts.excludeDates) {
      const withDates = maskDates(scanText);
      countMasked(scanText, withDates, 'date');
      scanText = withDates;
    }

    for (const m of scanText.matchAll(NUMBER_RE)) {
      totalCandidates++;
      const raw = m[1];
      const start = m.index ?? 0;
      const end = start + raw.length;
      const before = scanText.slice(Math.max(0, start - 12), start);
      const after = scanText.slice(end, end + 12);

      // 与英文字母紧邻的通常是型号、代码（如 5G、H1N1、ISO9001），货币前缀除外
      const prevChar = before.slice(-1);
      if (/[A-Za-z]/.test(prevChar) && !CURRENCY_PREFIX.test(before)) {
        excluded.code++;
        continue;
      }
      if (/^[A-Za-z]/.test(after) && !UNIT_SUFFIX.test(after)) {
        excluded.code++;
        continue;
      }

      if (PERCENT_AFTER.test(after)) {
        if (opts.excludePercent) {
          excluded.percent++;
          continue;
        }
      }

      if (ORDINAL_BEFORE.test(before) || ORDINAL_AFTER.test(after)) {
        excluded.ordinal++;
        continue;
      }

      const hasSeparator = raw.includes(',');
      const hasDecimal = raw.includes('.');
      const plain = raw.replace(/,/g, '');

      // 以 0 开头的整数（如 000001、0755）是代码或区号
      if (!hasDecimal && plain.length > 1 && plain.startsWith('0')) {
        excluded.code++;
        continue;
      }

      const value = Math.abs(Number(plain));

      if (opts.excludeYears && !hasSeparator && !hasDecimal && plain.length === 4 && value >= 1900 && value <= 2099) {
        excluded.year++;
        continue;
      }

      if (opts.amountsOnly && !hasSeparator && !hasDecimal) {
        excluded.notAmount++;
        continue;
      }

      if (!(value >= opts.minValue) || value === 0) {
        excluded.small++;
        continue;
      }

      const sig = significantDigits(plain);
      if (sig.length === 0) {
        excluded.small++;
        continue;
      }

      const item: ExtractedNumber = {
        raw,
        value,
        sig,
        page,
        loc: unit.label ?? String(page),
        context: unit.context ?? contextAround(text, start, end),
      };
      all.push(item);
      if (opts.dedupe) {
        const key = String(value);
        if (seen.has(key)) {
          excluded.duplicate++;
          continue;
        }
        seen.add(key);
      }

      numbers.push(item);
    }
  }

  return { numbers, all, excluded, totalCandidates };
}

export interface DuplicateEntry {
  raw: string;
  count: number;
  /** 出现的位置（页码、行号或单元格） */
  locs: string[];
}

/** 重复数值统计：异常频繁出现的同一金额可能说明数据被复制或编造 */
export function findDuplicates(numbers: ExtractedNumber[], top = 15): DuplicateEntry[] {
  const map = new Map<string, DuplicateEntry>();
  for (const n of numbers) {
    const key = String(n.value);
    const entry = map.get(key);
    if (entry) {
      entry.count++;
      if (!entry.locs.includes(n.loc)) entry.locs.push(n.loc);
    } else {
      map.set(key, { raw: n.raw, count: 1, locs: [n.loc] });
    }
  }
  return [...map.values()]
    .filter((e) => e.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, top);
}

// 财务报告的特征词：至少命中两类才按“财务报告”标准与 A 股定期报告基准对比，
// 论文、统计资料等其他文件使用通用标准
const REPORT_MARKERS = [
  /资产负债表|balance sheets?\b|statements? of financial position/i,
  /利润表|income statements?|statements? of (?:profit|comprehensive income)/i,
  /现金流量表|statements? of cash flows?|cash flow statements?/i,
  /营业收入|营业总收入|operating revenue/i,
  /归属于(?:上市公司|母公司)(?:股东|所有者)|attributable to (?:owners|shareholders|equity holders)/i,
  /每股收益|earnings per share/i,
];

export function looksLikeFinancialReport(pages: PageText[]): boolean {
  const text = pages.map((p) => p.text).join('\n');
  return REPORT_MARKERS.filter((re) => re.test(text)).length >= 2;
}

const QUARTERLY_COVER = /季度报告|quarterly report|form\s*10-?q\b/i;
const ANNUAL_COVER = /年度报告|annual report|form\s*10-?k\b|form\s*20-?f\b|universal registration document|integrated report/i;

/**
 * 识别文件信息：报告类型看前三页（封面、目录）中先出现的是“季度报告”还是“年度报告”，
 * 无法识别时为 null；语言按前十页汉字所占比例判断。
 * 在 520 份已知类型的真实报告上验证：无误判，约 2% 的封面没有可识别的文字。
 */
export function detectDocInfo(pages: PageText[]): { kind: 'quarterly' | 'annual' | null; lang: 'zh' | 'en' } {
  const head = pages
    .slice(0, 3)
    .map((p) => p.text)
    .join('\n');
  const q = head.search(QUARTERLY_COVER);
  const a = head.search(ANNUAL_COVER);
  const kind = q >= 0 && (a < 0 || q <= a) ? 'quarterly' : a >= 0 ? 'annual' : null;
  const sample = pages
    .slice(0, 10)
    .map((p) => p.text)
    .join('');
  const cjk = sample.match(/[一-鿿]/g)?.length ?? 0;
  return { kind, lang: cjk > 0.05 * Math.max(sample.length, 1) ? 'zh' : 'en' };
}

/**
 * 文字编码损坏：PDF 字体缺少 Unicode 映射时，提取出的“文字”是一串控制字符和错位字母，
 * 其中的数字没有意义。控制字符超过 2% 的页面视为无法识别。
 */
export function isGarbledText(text: string): boolean {
  if (text.length < 50) return false;
  const ctrl = text.match(/[\x01-\x08\x0e-\x1f]/g)?.length ?? 0;
  return ctrl / text.length > 0.02;
}
