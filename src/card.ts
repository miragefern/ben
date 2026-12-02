/**
 * 生成社交分享图（1080×1350 竖图，适合朋友圈、小红书、微博），
 * 包含结论、首位数字分布对比图、关键指标和回到本站的二维码。
 */

import { encode } from 'uqr';
import { expectedProportion, type TestResult } from './benford';
import { disclaimer } from './share';
import { t } from './i18n';

const W = 1080;
const H = 1350;
const FONT = `"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "WenQuanYi Zen Hei", system-ui, sans-serif`;

const C = {
  page: '#f9f9f9',
  surface: '#ffffff',
  text: '#191919',
  text2: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  actual: '#257de0',
  expected: '#f47230',
  border: 'rgba(11,11,11,0.10)',
};

export const STATUS_COLORS = {
  good: '#0aac23',
  warning: '#fbb315',
  serious: '#f18a59',
  critical: '#dc3c3d',
  neutral: '#c2c2c2',
};

export interface CardStat {
  label: string;
  value: string;
}

export interface CardContent {
  eyebrow: string; // 顶部小字，如“本福特定律检测报告”
  title: string; // 被检测对象 / 挑战标题
  pill: { text: string; color: string };
  headline: string; // 一句话结论
  first: TestResult; // 首位数字检验结果
  stats: CardStat[];
  qrUrl: string;
  qrCaption: string;
  siteLabel: string;
}

function font(size: number, weight = 400): string {
  return `${weight} ${size}px ${FONT}`;
}

/** 换行：中文按字、英文按词，最多 maxLines 行，超出加省略号 */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const tokens = text.match(/[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]|[^\s\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]+\s*|\s+/g) ?? [];
  const lines: string[] = [];
  let line = '';
  for (const tok of tokens) {
    if (ctx.measureText((line + tok).trimEnd()).width > maxWidth && line) {
      lines.push(line.trimEnd());
      line = tok.trimStart();
      if (lines.length === maxLines) break;
    } else {
      line += tok;
    }
  }
  line = line.trimEnd();
  if (lines.length < maxLines && line) lines.push(line);
  else if (lines.length === maxLines && line) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last + '…').width > maxWidth && last.length) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawChart(ctx: CanvasRenderingContext2D, result: TestResult, x: number, y: number, w: number, h: number): void {
  const m = { top: 56, right: 24, bottom: 48, left: 72 };
  const plotW = w - m.left - m.right;
  const plotH = h - m.top - m.bottom;
  const maxV = Math.max(0.35, ...result.rows.map((r) => r.actual));
  const yMax = Math.ceil(maxV * 10) / 10;
  const py = (v: number) => y + m.top + plotH - (v / yMax) * plotH;
  const band = plotW / 9;
  const cx = (i: number) => x + m.left + band * i + band / 2;
  const barW = 44;

  // 图例
  ctx.font = font(24);
  ctx.textBaseline = 'middle';
  let lx = x + m.left;
  const ly = y + 22;
  ctx.fillStyle = C.actual;
  roundRect(ctx, lx, ly - 10, 16, 20, 3);
  ctx.fill();
  ctx.fillStyle = C.text2;
  ctx.fillText(t('card.legendActual'), lx + 26, ly);
  lx += 26 + ctx.measureText(t('card.legendActual')).width + 36;
  ctx.strokeStyle = C.expected;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(lx, ly);
  ctx.lineTo(lx + 32, ly);
  ctx.stroke();
  ctx.fillStyle = C.text2;
  ctx.fillText(t('card.legendExpected'), lx + 44, ly);

  // 网格与刻度
  ctx.font = font(22);
  ctx.textAlign = 'right';
  for (let v = 0; v <= yMax + 1e-9; v += 0.1) {
    const yy = Math.round(py(v)) + 0.5;
    ctx.strokeStyle = v === 0 ? C.axis : C.grid;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + m.left, yy);
    ctx.lineTo(x + w - m.right, yy);
    ctx.stroke();
    ctx.fillStyle = C.text2;
    ctx.fillText(`${Math.round(v * 100)}%`, x + m.left - 14, yy);
  }

  // 柱子（顶部圆角，底部直角）
  result.rows.forEach((r, i) => {
    const top = py(r.actual);
    const bottom = py(0);
    const h0 = bottom - top;
    if (h0 <= 0) return;
    const bx = cx(i) - barW / 2;
    const rr = Math.min(8, h0);
    ctx.fillStyle = C.actual;
    ctx.beginPath();
    ctx.moveTo(bx, bottom);
    ctx.lineTo(bx, top + rr);
    ctx.arcTo(bx, top, bx + rr, top, rr);
    ctx.lineTo(bx + barW - rr, top);
    ctx.arcTo(bx + barW, top, bx + barW, top + rr, rr);
    ctx.lineTo(bx + barW, bottom);
    ctx.closePath();
    ctx.fill();
  });

  // 期望折线与圆点
  ctx.strokeStyle = C.expected;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < 9; i++) {
    const yy = py(expectedProportion('first', i + 1));
    if (i === 0) ctx.moveTo(cx(i), yy);
    else ctx.lineTo(cx(i), yy);
  }
  ctx.stroke();
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.arc(cx(i), py(expectedProportion('first', i + 1)), 8, 0, Math.PI * 2);
    ctx.fillStyle = C.expected;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.surface;
    ctx.stroke();
  }

  // 横轴
  ctx.font = font(24);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.text2;
  for (let i = 0; i < 9; i++) ctx.fillText(String(i + 1), cx(i), y + h - m.bottom + 26);
  ctx.textAlign = 'left';
}

function drawQr(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number): void {
  const qr = encode(text, { ecc: 'M', border: 0 });
  const cell = size / qr.size;
  ctx.fillStyle = C.surface;
  ctx.fillRect(x - 12, y - 12, size + 24, size + 24);
  ctx.fillStyle = C.text;
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.data[r][c]) ctx.fillRect(x + c * cell, y + r * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
}

export function renderShareCard(content: CardContent): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const pad = 72;

  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);

  // 品牌
  ctx.fillStyle = C.actual;
  roundRect(ctx, pad, pad, 56, 56, 12);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillRect(pad + 12, pad + 14, 8, 30);
  ctx.fillRect(pad + 24, pad + 28, 8, 16);
  ctx.fillRect(pad + 36, pad + 36, 8, 8);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.text2;
  ctx.font = font(28);
  ctx.fillText(content.eyebrow, pad + 76, pad + 28);

  // 标题
  let y = pad + 120;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.text;
  ctx.font = font(56, 700);
  for (const line of wrap(ctx, content.title, W - pad * 2, 2)) {
    y += 64;
    ctx.fillText(line, pad, y);
  }

  // 结论标签 + 一句话
  y += 40;
  ctx.font = font(30, 600);
  const pillW = ctx.measureText(content.pill.text).width + 64;
  ctx.fillStyle = C.surface;
  roundRect(ctx, pad, y, pillW, 56, 28);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = content.pill.color;
  ctx.stroke();
  ctx.fillStyle = content.pill.color;
  ctx.beginPath();
  ctx.arc(pad + 28, y + 28, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.text;
  ctx.textBaseline = 'middle';
  ctx.fillText(content.pill.text, pad + 46, y + 29);
  ctx.textBaseline = 'alphabetic';
  ctx.font = font(30);
  ctx.fillStyle = C.text2;
  const headLines = wrap(ctx, content.headline, W - pad * 2, 2);
  headLines.forEach((line, i) => ctx.fillText(line, pad, y + 104 + i * 42));
  y += 104 + (headLines.length - 1) * 42 + 32;

  // 底部与指标位置固定，图表占用中间剩余高度
  const qrSize = 150;
  const fy = H - pad - qrSize;
  const statsY = fy - 36 - 128;

  // 图表卡片
  const chartH = statsY - 40 - y;
  ctx.fillStyle = C.surface;
  roundRect(ctx, pad, y, W - pad * 2, chartH, 24);
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawChart(ctx, content.first, pad + 16, y + 16, W - pad * 2 - 32, chartH - 24);
  y = statsY;

  // 指标
  const colW = (W - pad * 2) / content.stats.length;
  content.stats.forEach((s, i) => {
    const sx = pad + colW * i;
    ctx.fillStyle = C.text2;
    ctx.font = font(24);
    ctx.fillText(s.label, sx, y + 24);
    ctx.fillStyle = C.text;
    ctx.font = font(44, 600);
    ctx.fillText(s.value, sx, y + 80);
  });

  // 底部：二维码 + 说明
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, fy - 36);
  ctx.lineTo(W - pad, fy - 36);
  ctx.stroke();
  drawQr(ctx, content.qrUrl, W - pad - qrSize, fy, qrSize);
  ctx.fillStyle = C.text;
  ctx.font = font(34, 600);
  ctx.fillText(content.qrCaption, pad, fy + 44);
  ctx.fillStyle = C.text2;
  ctx.font = font(26);
  ctx.fillText(content.siteLabel, pad, fy + 92);
  ctx.font = font(22);
  ctx.fillText(`* ${disclaimer()}`, pad, fy + 140);

  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('share.imageError')))), 'image/png'),
  );
}
