/**
 * PDF 文本片段拼接（纯函数，便于在 Node 中测试）。
 */

import type { TextItem } from 'pdfjs-dist/types/src/display/api';

/**
 * 把一页的文本片段拼成字符串。
 * 有些 PDF 把每个字符单独存放，直接用空格拼接会把 "1,234" 拆成 "1 , 2 3 4"，
 * 因此根据片段的坐标判断它们在同一行是否紧挨着。
 */
export function joinTextItems(items: TextItem[]): string {
  let out = '';
  let prev: TextItem | null = null;
  for (const item of items) {
    if (prev) {
      const [, , , , px, py] = prev.transform as number[];
      const [, , , , x, y] = item.transform as number[];
      const h = Math.max(Math.abs(prev.height), Math.abs(item.height), 1);
      const sameLine = Math.abs(y - py) < h * 0.5;
      const gap = x - (px + prev.width);
      if (prev.hasEOL || !sameLine) out += '\n';
      else if (gap > h * 0.15) out += ' ';
    }
    out += item.str;
    prev = item;
  }
  return out;
}

const PAGE_NO_LINE = /^(?:[-–—_\s]*(\d{1,4})[-–—_\s]*|(\d{1,4})\s*\/\s*\d{1,4}|page\s+(\d{1,4})(?:\s+of\s+\d{1,4})?)$/i;

/**
 * 页眉页脚中单独成行的页码（如 “15”、“- 15 -”、“15 / 24”、“Page 15”）不是数据。
 * 只检查每页前两行和后两行，改写成“第 N 页”，交给页码规则排除并计入“页码/序号”。
 */
export function markPageNumberLines(text: string): string {
  const lines = text.split('\n');
  const nonEmpty = lines.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
  const edges = new Set([...nonEmpty.slice(0, 2), ...nonEmpty.slice(-2)]);
  for (const i of edges) {
    const m = lines[i].trim().match(PAGE_NO_LINE);
    if (m) lines[i] = `第 ${m[1] ?? m[2] ?? m[3]} 页`;
  }
  return lines.join('\n');
}
