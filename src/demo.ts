/**
 * 生成演示用的模拟“财报文本”，帮助用户直观理解正常数据与编造数据的区别。
 * 数据完全是随机生成的，不对应任何真实公司。
 */

import type { PageText } from './extract';
import { getLang } from './i18n';

const ITEMS_EN = [
  'Cash and cash equivalents', 'Accounts receivable', 'Prepayments', 'Other receivables', 'Inventories',
  'Property, plant and equipment', 'Construction in progress', 'Intangible assets', 'Short-term borrowings',
  'Accounts payable', 'Contract liabilities', 'Employee benefits payable', 'Taxes payable', 'Revenue',
  'Cost of sales', 'Selling expenses', 'Administrative expenses', 'R&D expenses', 'Finance costs',
  'Investment income', 'Other income', 'Income tax expense',
];

const ITEMS_ZH = [
  '货币资金', '应收账款', '预付款项', '其他应收款', '存货', '固定资产', '在建工程', '无形资产',
  '短期借款', '应付账款', '合同负债', '应付职工薪酬', '应交税费', '营业收入', '营业成本',
  '销售费用', '管理费用', '研发费用', '财务费用', '投资收益', '营业外收入', '所得税费用',
];

// 可复现的伪随机数（mulberry32）
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmt(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 自然形成的数据：跨越多个数量级的对数均匀分布，服从本福特定律 */
function naturalAmount(r: () => number): number {
  return 10 ** (3 + r() * 6);
}

/**
 * 人为编造的数据：编造者倾向于让各个数字“看起来随机”，
 * 首位数字接近均匀分布，并偏爱 5～8 开头的“体面”数字。
 */
function fabricatedAmount(r: () => number): number {
  const weights = [0.08, 0.08, 0.09, 0.1, 0.14, 0.14, 0.14, 0.13, 0.1];
  let x = r();
  let first = 1;
  for (let i = 0; i < 9; i++) {
    x -= weights[i];
    if (x <= 0) {
      first = i + 1;
      break;
    }
  }
  const magnitude = 10 ** (3 + Math.floor(r() * 6));
  return (first + r()) * magnitude;
}

export function generateDemo(kind: 'natural' | 'fabricated', count = 1500): PageText[] {
  const r = rng(kind === 'natural' ? 20240101 : 20240202);
  const gen = kind === 'natural' ? naturalAmount : fabricatedAmount;
  const en = getLang() === 'en';
  const items = en ? ITEMS_EN : ITEMS_ZH;
  const pages: PageText[] = [];
  const perPage = 60;
  let page = 1;
  let lines: string[] = [];
  for (let i = 0; i < count; i += 2) {
    const item = items[Math.floor(r() * items.length)];
    const note = 1 + Math.floor(r() * 9);
    lines.push(`${item} ${en ? `Note ${note}` : `附注五、${note}`} ${fmt(gen(r))} ${fmt(gen(r))}`);
    if (lines.length * 2 >= perPage) {
      const header = en
        ? 'Sample Co. Annual Report 2024\nItem Note December 31, 2024 December 31, 2023'
        : '示例公司 2024年年度报告\n项目 附注 期末余额 上年年末余额';
      const footer = en ? `Page ${page}` : `第 ${page} 页`;
      pages.push({ page, text: `${header}\n${lines.join('\n')}\n${footer}` });
      lines = [];
      page++;
    }
  }
  if (lines.length) pages.push({ page, text: lines.join('\n') });
  return pages;
}
