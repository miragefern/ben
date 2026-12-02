/**
 * 用 PDF.js 在浏览器本地解析 PDF 文本，文件不会上传到任何服务器。
 */

import * as pdfjs from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { isGarbledText, type PageText } from './extract';
import { joinTextItems, markPageNumberLines } from './pdftext';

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
  /** 文字编码无法识别、已跳过的页码 */
  garbledPages: number[];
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
  const garbledPages: number[] = [];
  let totalChars = 0;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = content.items.filter((it): it is TextItem => 'str' in it);
      let text = markPageNumberLines(joinTextItems(items));
      if (isGarbledText(text)) {
        garbledPages.push(i);
        text = '';
      }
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
    likelyScanned: totalChars < pages.length * 30 && garbledPages.length < pages.length / 2,
    garbledPages,
  };
}
