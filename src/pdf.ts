/**
 * 用 PDF.js 在浏览器本地解析 PDF 文本，文件不会上传到任何服务器。
 */

import * as pdfjs from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PageText } from './extract';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// CMap 与标准字体放在站点根目录的 pdfjs/ 下。按脚本自身的位置解析（构建后脚本在 assets/，
// 开发时在 src/），这样中文页 / 和英文页 /en/ 都能找到同一份文件。
// （先存到变量里，避免 Vite 把 new URL(..., import.meta.url) 当作静态资源处理）
const scriptUrl = import.meta.url;
const ASSET_BASE = new URL('../pdfjs/', scriptUrl).href;

export interface PdfTextResult {
  pages: PageText[];
  pageCount: number;
  /** 文本过少，可能是扫描件（没有文本层） */
  likelyScanned: boolean;
}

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

export async function extractPdfText(
  data: ArrayBuffer,
  onProgress?: (done: number, total: number) => void,
): Promise<PdfTextResult> {
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${ASSET_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
  });
  const doc = await task.promise;

  const pages: PageText[] = [];
  let totalChars = 0;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = content.items.filter((it): it is TextItem => 'str' in it);
      const text = joinTextItems(items);
      totalChars += text.replace(/\s/g, '').length;
      pages.push({ page: i, text });
      page.cleanup();
      onProgress?.(i, doc.numPages);
    }
  } finally {
    await task.destroy();
  }

  return {
    pages,
    pageCount: pages.length,
    likelyScanned: totalChars < pages.length * 30,
  };
}
