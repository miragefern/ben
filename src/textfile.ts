/**
 * 读取 TXT / Markdown 文件。
 *
 * - 自动识别编码：BOM（UTF-8 / UTF-16）→ 严格 UTF-8 → GB18030（兼容 GBK/GB2312，
 *   中文 Windows 下保存的 txt 常用此编码）。
 * - 文本文件没有“页”，改为按行定位：每一行作为一个单元，行号即原文件中的行号。
 * - Markdown 中的链接地址、图片地址、front matter、HTML 标签、有序列表序号等会干扰统计，
 *   逐行清除（只清空内容、不删除行），保证行号与原文件一致。
 */

import type { PageText } from './extract';

export type TextKind = 'txt' | 'md';

export function textKind(name: string, type = ''): TextKind | null {
  if (/\.(md|markdown|mdown|mkd)$/i.test(name) || type === 'text/markdown') return 'md';
  if (/\.txt$/i.test(name) || type === 'text/plain') return 'txt';
  return null;
}

export interface DecodedText {
  text: string;
  encoding: string;
}

export class NotTextError extends Error {}

export function decodeText(buffer: ArrayBuffer): DecodedText {
  const bytes = new Uint8Array(buffer);
  let decoded: DecodedText;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    decoded = { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8' };
  } else if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    decoded = { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16LE' };
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    decoded = { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16BE' };
  } else {
    try {
      decoded = { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
    } catch {
      decoded = { text: new TextDecoder('gb18030').decode(bytes), encoding: 'GB18030' };
    }
  }
  // 大量 NUL 字符说明是二进制文件（例如改了扩展名的 docx / xlsx）
  const nul = decoded.text.length ? (decoded.text.match(/\u0000/g)?.length ?? 0) / decoded.text.length : 0;
  if (nul > 0.01) throw new NotTextError('binary');
  return decoded;
}

const BLANK = (m: string) => ' '.repeat(m.length);

/** 逐行清理 Markdown 语法，返回与原文行数相同的数组 */
export function stripMarkdownLines(lines: string[]): string[] {
  const out = [...lines];
  let i = 0;

  // YAML front matter：--- … --- 位于文件开头
  if (out[0]?.trim() === '---') {
    const end = out.findIndex((l, idx) => idx > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) {
      for (let k = 0; k <= end; k++) out[k] = '';
      i = end + 1;
    }
  }

  for (; i < out.length; i++) {
    let l = out[i];
    if (/^\s*(```|~~~)/.test(l)) {
      out[i] = ''; // 代码块分隔行；代码块内容保留（可能是纯文本表格）
      continue;
    }
    if (/^\s{0,3}\[[^\]]+\]:\s*\S+/.test(l)) {
      out[i] = ''; // 链接引用定义 [id]: https://…
      continue;
    }
    l = l
      .replace(/<!--.*?-->/g, BLANK)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => alt) // 图片 → 替代文字
      .replace(/\[([^\]]*)\]\([^)]*\)/g, (_m, text: string) => text) // 链接 → 链接文字
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, (_m, text: string) => text) // 引用式链接
      .replace(/\[\^[^\]]+\]/g, BLANK) // 脚注引用 [^1]
      .replace(/<\/?[a-zA-Z][^>]*>/g, BLANK) // HTML 标签与 <https://…> 自动链接
      .replace(/^(\s*(?:>\s*)*)\d{1,9}[.)](\s+)/, (_m, pre: string, sp: string) => pre + '  ' + sp) // 有序列表序号
      .replace(/^(\s*)#{1,6}\s/, (m) => ' '.repeat(m.length)); // 标题标记
    out[i] = l;
  }
  return out;
}

/** 把文本拆成“行”单元；空行跳过，但行号保持与原文件一致 */
export function textToLines(text: string, kind: TextKind): PageText[] {
  let lines = text.split(/\r\n|\r|\n/);
  if (kind === 'md') lines = stripMarkdownLines(lines);
  const units: PageText[] = [];
  lines.forEach((l, idx) => {
    if (l.trim()) units.push({ page: idx + 1, text: l });
  });
  return units;
}

export interface ParsedTextFile {
  units: PageText[];
  lineCount: number;
  encoding: string;
}

export function parseTextFile(buffer: ArrayBuffer, kind: TextKind): ParsedTextFile {
  const { text, encoding } = decodeText(buffer);
  return {
    units: textToLines(text, kind),
    lineCount: text.split(/\r\n|\r|\n/).length,
    encoding,
  };
}
