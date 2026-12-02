/**
 * 实际分布（柱）与本福特期望分布（折线）对比图，纯 SVG 绘制。
 */

import { testLabel, type TestResult, type DigitRow } from './benford';
import { t, fmtInt } from './i18n';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent?: Element,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

/** 选出“整齐”的刻度间隔 */
function niceStep(max: number, ticks: number): number {
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

/** 顶部圆角、底部直角的柱子路径 */
function barPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export interface ChartOptions {
  selected: number | null;
  /** 是否可以点击柱子筛选数字（分享结果、挑战中不可用） */
  selectable?: boolean;
  /** 是否标出显著偏离的数字位（合计数据样本极大，任何微小差异都“显著”，不宜标出） */
  marks?: boolean;
  onSelect: (digit: number | null) => void;
}

export function renderChart(container: HTMLElement, result: TestResult, opts: ChartOptions): void {
  container.innerHTML = '';
  const rows = result.rows;
  const dense = rows.length > 20;

  const width = Math.max(container.clientWidth || 720, 320);
  const height = 320;
  const m = { top: 24, right: 16, bottom: 40, left: 48 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;

  const maxVal = Math.max(...rows.map((r) => Math.max(r.actual, r.expected)), 0.01);
  const step = niceStep(maxVal, 5);
  const yMax = Math.ceil((maxVal * 1.08) / step) * step;
  const y = (v: number) => m.top + plotH - (v / yMax) * plotH;

  const band = plotW / rows.length;
  const barW = Math.min(24, Math.max(2, band - 2));
  const cx = (i: number) => m.left + band * i + band / 2;

  const svg = el('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: 'img',
    'aria-label': t('chart.aria', { test: testLabel(result.kind) }),
    class: 'chart-svg',
  });

  // 网格线与纵轴刻度
  const grid = el('g', { class: 'grid' }, svg);
  for (let v = 0; v <= yMax + 1e-9; v += step) {
    const yy = y(v);
    el('line', { x1: m.left, x2: width - m.right, y1: yy, y2: yy, class: v === 0 ? 'baseline' : 'gridline' }, grid);
    const label = el('text', { x: m.left - 8, y: yy, class: 'tick tick-y', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, grid);
    label.textContent = pct(v, step < 0.01 ? 1 : 0);
  }

  // 横轴刻度：密集时每 10 个标一次
  const xAxis = el('g', { class: 'x-axis' }, svg);
  rows.forEach((r, i) => {
    if (dense && r.digit % 10 !== 0 && r.digit !== 99) return;
    const label = el('text', { x: cx(i), y: m.top + plotH + 18, class: 'tick', 'text-anchor': 'middle' }, xAxis);
    label.textContent = String(r.digit);
  });
  const axisTitle = el('text', { x: m.left + plotW / 2, y: height - 4, class: 'axis-title', 'text-anchor': 'middle' }, svg);
  axisTitle.textContent = t('chart.axis');

  // 实际分布柱
  const bars = el('g', { class: 'bars' }, svg);
  rows.forEach((r, i) => {
    const top = y(r.actual);
    const h = m.top + plotH - top;
    const d = barPath(cx(i) - barW / 2, top, barW, h, dense ? 2 : 4);
    if (!d) return;
    const cls = ['bar'];
    if (opts.selected !== null) cls.push(opts.selected === r.digit ? 'bar-selected' : 'bar-dim');
    el('path', { d, class: cls.join(' ') }, bars);
  });

  // 显著偏离标记（仅 1% 水平显著的位，避免标注过多）
  const marks = el('g', { class: 'marks' }, svg);
  rows.forEach((r, i) => {
    if (r.significance < 2 || opts.marks === false) return;
    const yy = Math.min(y(r.actual), y(r.expected)) - 8;
    const label = el('text', { x: cx(i), y: yy, class: 'sig-mark', 'text-anchor': 'middle' }, marks);
    label.textContent = r.diff > 0 ? '▲' : '▼';
  });

  // 期望分布折线
  const linePath = rows.map((r, i) => `${i === 0 ? 'M' : 'L'}${cx(i)},${y(r.expected)}`).join('');
  el('path', { d: linePath, class: 'expected-line' }, svg);
  if (!dense) {
    rows.forEach((r, i) => el('circle', { cx: cx(i), cy: y(r.expected), r: 4, class: 'expected-dot' }, svg));
  }

  // 悬停与点击的命中区域（整列，比柱子本身更大）
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip';
  tooltip.hidden = true;
  const hover = el('g', { class: 'hits' }, svg);
  const guide = el('line', { y1: m.top, y2: m.top + plotH, class: 'hover-guide', visibility: 'hidden' }, svg);

  rows.forEach((r, i) => {
    const hit = el('rect', {
      x: m.left + band * i,
      y: m.top,
      width: band,
      height: plotH,
      class: 'hit',
      // 可点击筛选时是按钮，否则只是带说明的图形
      role: opts.selectable === false ? 'img' : 'button',
      tabindex: dense || opts.selectable === false ? -1 : 0,
      'aria-label': tooltipText(r),
    }, hover);
    const show = () => {
      guide.setAttribute('x1', String(cx(i)));
      guide.setAttribute('x2', String(cx(i)));
      guide.setAttribute('visibility', 'visible');
      tooltip.innerHTML = tooltipHtml(r, opts.selectable !== false);
      tooltip.hidden = false;
      const left = Math.min(Math.max(cx(i) - 90, 0), width - 190);
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${Math.max(y(Math.max(r.actual, r.expected)) - 110, 0)}px`;
    };
    const hide = () => {
      guide.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', hide);
    hit.addEventListener('blur', hide);
    if (opts.selectable === false) {
      hit.style.cursor = 'default';
      return;
    }
    const toggle = () => opts.onSelect(opts.selected === r.digit ? null : r.digit);
    hit.addEventListener('click', toggle);
    hit.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  });

  container.appendChild(svg);
  container.appendChild(tooltip);
}

function tooltipText(r: DigitRow): string {
  return t('tt.aria', { d: r.digit, a: pct(r.actual, 2), e: pct(r.expected, 2), z: r.z.toFixed(2) });
}

function tooltipHtml(r: DigitRow, selectable: boolean): string {
  const sig = t(r.significance === 2 ? 'tt.sig2' : r.significance === 1 ? 'tt.sig1' : 'tt.sig0');
  return `<div class="tt-title">${t('tt.digit', { d: r.digit })}</div>
    <div class="tt-row"><span class="key key-actual"></span>${t('tt.actual')} <b>${pct(r.actual, 2)}</b>${t('tt.count', { n: fmtInt(r.count) })}</div>
    <div class="tt-row"><span class="key key-expected"></span>${t('tt.expected')} <b>${pct(r.expected, 2)}</b></div>
    <div class="tt-row tt-muted">Z = ${r.z.toFixed(2)} · ${sig}</div>
    ${selectable ? `<div class="tt-row tt-muted">${t('tt.click')}</div>` : ''}`;
}
