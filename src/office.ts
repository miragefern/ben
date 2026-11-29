/**
 * Office 文档与表格：xlsx / xlsm / xls / ods（SheetJS）、csv / tsv、docx、doc。
 *
 * 表格类文件按“单元格”定位（Sheet1!B5），上下文是该单元格所在的整行；
 * Word 文档按段落 / 表格行定位。所有格式最终都转换成 PageText 单元，
 * 交给与 PDF 相同的数字提取规则处理。
 */

import type { PageText } from './extract';
import { decodeText } from './textfile';
import { t } from './i18n';

export type OfficeKind = 'xlsx' | 'xls' | 'ods' | 'csv' | 'docx' | 'doc';
export type DocUnit = 'cell' | 'para';

export function officeKind(name: string, type = ''): OfficeKind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (['xlsx', 'xlsm', 'xlsb'].includes(ext)) return 'xlsx';
  if (ext === 'xls') return 'xls';
  if (ext === 'ods') return 'ods';
  if (['csv', 'tsv'].includes(ext) || type === 'text/csv' || type === 'text/tab-separated-values') return 'csv';
  if (ext === 'docx') return 'docx';
  if (ext === 'doc') return 'doc';
  return null;
}

export interface ParsedDocument {
  units: PageText[];
  unit: DocUnit;
  /** 表格：工作表数与有数据的行数；文档：段落数与表格数 */
  sheets?: number;
  rows?: number;
  paragraphs?: number;
  tables?: number;
  encoding?: string;
}

export class UnsupportedDocError extends Error {
  constructor(public reason: 'encrypted' | 'oldWord' | 'corrupt') {
    super(reason);
  }
}

// ---------------------------------------------------------------------------
// 表格（工作表 / CSV）→ 单元

export interface GridCell {
  r: number; // 0 起始的行号
  c: number; // 0 起始的列号
  text: string; // 显示文本
  /** 单元格是整数值时记录下来，用于识别序号列 */
  int?: number;
}

export function columnName(c: number): string {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * 识别序号列（1, 2, 3, …）：这类列不是自然数据，会显著污染检验。
 * 条件：至少 5 个整数单元格，且 80% 以上相邻行的值恰好加 1。
 */
export function sequenceColumns(cells: GridCell[]): Set<number> {
  const byCol = new Map<number, GridCell[]>();
  for (const cell of cells) {
    if (cell.int === undefined) continue;
    const list = byCol.get(cell.c) ?? [];
    list.push(cell);
    byCol.set(cell.c, list);
  }
  const result = new Set<number>();
  for (const [c, list] of byCol) {
    if (list.length < 5) continue;
    list.sort((a, b) => a.r - b.r);
    let steps = 0;
    for (let i = 1; i < list.length; i++) {
      if (list[i].r === list[i - 1].r + 1 && list[i].int === list[i - 1].int! + 1) steps++;
    }
    if (steps / (list.length - 1) >= 0.8) result.add(c);
  }
  return result;
}

function rowContext(row: GridCell[], target: GridCell): string {
  const i = row.indexOf(target);
  const parts = row.slice(Math.max(0, i - 3), i + 4).map((cell) => (cell === target ? `【${cell.text}】` : cell.text));
  return `${i > 3 ? '… | ' : ''}${parts.join(' | ')}${i + 4 < row.length ? ' | …' : ''}`;
}

/** 把一个工作表的单元格转换成提取单元；sheetName 为 null 时（CSV）位置只写单元格地址 */
export function gridToUnits(cells: GridCell[], sheetName: string | null): PageText[] {
  const seq = sequenceColumns(cells);
  const rows = new Map<number, GridCell[]>();
  for (const cell of cells) {
    if (!cell.text.trim()) continue;
    const list = rows.get(cell.r) ?? [];
    list.push(cell);
    rows.set(cell.r, list);
  }
  const units: PageText[] = [];
  for (const r of [...rows.keys()].sort((a, b) => a - b)) {
    const row = rows.get(r)!.sort((a, b) => a.c - b.c);
    for (const cell of row) {
      if (!/\d/.test(cell.text)) continue;
      const addr = `${columnName(cell.c)}${r + 1}`;
      units.push({
        page: r + 1,
        text: cell.text,
        label: sheetName === null ? addr : `${sheetName}!${addr}`,
        context: rowContext(row, cell),
        exclude: seq.has(cell.c) ? 'ordinal' : undefined,
      });
    }
  }
  return units;
}

// ---------------------------------------------------------------------------
// CSV

/** 根据前几行判断分隔符：各行出现次数一致且最多的那个 */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',';
  let bestScore = 0;
  for (const d of [',', '\t', ';', '|']) {
    const counts = lines.map((l) => l.replace(/"[^"]*"/g, '').split(d).length - 1);
    const freq = new Map<number, number>();
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1);
    let mode = 0;
    let modeFreq = 0;
    for (const [c, f] of freq) if (f > modeFreq || (f === modeFreq && c > mode)) [mode, modeFreq] = [c, f];
    const score = lines.length && modeFreq / lines.length >= 0.6 ? mode * modeFreq : 0;
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

/** RFC 4180 CSV 解析：支持引号、转义引号 ""、引号内换行，以及 Excel 的 sep= 首行 */
export function parseCsv(text: string, delimiter?: string): string[][] {
  let body = text;
  const sep = body.match(/^sep=(.)\r?\n/i);
  if (sep) body = body.slice(sep[0].length);
  const d = delimiter ?? sep?.[1] ?? detectDelimiter(body);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === d) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseCsvFile(buffer: ArrayBuffer, name = ''): ParsedDocument {
  const { text, encoding } = decodeText(buffer);
  const rows = parseCsv(text, /\.tsv$/i.test(name) ? '\t' : undefined);
  const cells: GridCell[] = [];
  rows.forEach((row, r) =>
    row.forEach((raw, c) => {
      const text = raw.trim();
      if (!text) return;
      cells.push({ r, c, text, int: /^-?\d+$/.test(text) ? Number(text) : undefined });
    }),
  );
  return {
    units: gridToUnits(cells, null),
    unit: 'cell',
    rows: rows.filter((r) => r.some((f) => f.trim())).length,
    encoding,
  };
}

// ---------------------------------------------------------------------------
// Excel / ODS（SheetJS）

interface SheetCell {
  t?: string;
  v?: unknown;
  w?: string;
  z?: string | number;
}

/** 把数值格式化为不带科学计数法的字符串，最多 15 位有效数字（去掉浮点误差） */
export function plainNumber(v: number): string {
  return v.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 });
}

function isZip(buffer: ArrayBuffer): boolean {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

export async function parseWorkbook(buffer: ArrayBuffer, kind: OfficeKind = 'xlsx'): Promise<ParsedDocument> {
  // xlsx / ods 必须是 zip；加密的 xlsx 是 OLE 复合文件。
  // .xls 不做限制：不少银行、ERP 导出的 .xls 实际是 HTML 或制表符分隔的文本，SheetJS 都能读取。
  if (kind !== 'xls' && !isZip(buffer)) throw new UnsupportedDocError(isCfb(buffer) ? 'encrypted' : 'corrupt');
  const XLSX = await import('xlsx');
  let wb: ReturnType<typeof XLSX.read>;
  try {
    wb = XLSX.read(new Uint8Array(buffer), { type: 'array', dense: true, cellNF: true, cellText: true });
  } catch (err) {
    if (/password|encrypt/i.test(String(err))) throw new UnsupportedDocError('encrypted');
    throw err;
  }

  const displayText = (cell: SheetCell): string => {
    if (cell.t === 'n' && typeof cell.v === 'number') {
      const fmt = typeof cell.z === 'string' ? cell.z : '';
      // 日期格式的单元格在 Excel 中存成序列号（如 45657），统一写成 ISO 日期，交给日期规则排除
      if (fmt && XLSX.SSF.is_date(fmt)) {
        const d = XLSX.SSF.parse_date_code(cell.v);
        if (d) return cell.v < 1 ? `${d.H}:${String(d.M).padStart(2, '0')}` : `${d.y}-${d.m}-${d.d}`;
      }
      if (cell.w && !/e/i.test(cell.w)) return cell.w; // 显示文本（含千分位、百分号）
      return plainNumber(cell.v);
    }
    if (cell.t === 's' || cell.t === 'str') return String(cell.v ?? '');
    if (cell.t === 'd') return cell.w ?? '';
    return ''; // 布尔、错误、空单元格
  };

  const units: PageText[] = [];
  let rows = 0;
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name] as { '!data'?: (SheetCell | undefined)[][] };
    const data = sheet['!data'] ?? [];
    const cells: GridCell[] = [];
    data.forEach((row, r) => {
      if (!row) return;
      let hasData = false;
      row.forEach((cell, c) => {
        if (!cell) return;
        const text = displayText(cell).trim();
        if (!text) return;
        hasData = true;
        const isInt = cell.t === 'n' && Number.isInteger(cell.v) && !/[%:/-]/.test(text);
        cells.push({ r, c, text, int: isInt ? (cell.v as number) : undefined });
      });
      if (hasData) rows++;
    });
    units.push(...gridToUnits(cells, name));
  }
  return { units, unit: 'cell', sheets: wb.SheetNames.length, rows };
}

// ---------------------------------------------------------------------------
// Word：docx

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return XML_ENTITIES[e] ?? m;
  });
}

interface TableFrame {
  id: number;
  row: number;
  cells: string[];
  cell: string;
}

/**
 * 解析 word/document.xml：正文段落与表格行分别作为单元。
 * - 只读取 w:t（正文文字）；修订中被删除的文字（w:delText）、域代码（w:instrText）自然被忽略
 * - mc:Fallback 中是文本框等内容的兼容副本，跳过以免重复计数
 */
export function parseDocxXml(xml: string): ParsedDocument {
  const units: PageText[] = [];
  const tables: TableFrame[] = [];
  let tableCount = 0;
  let paragraphs = 0;
  let para = '';
  let inText = false;
  let skipDepth = 0;
  let seq = 0;

  const re = /<(\/?)([\w:.-]+)[^>]*?(\/?)>|([^<]+)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const [, close, tag, selfClose, text] = m;
    if (text !== undefined) {
      if (inText && !skipDepth) para += decodeXml(text);
      continue;
    }
    if (tag === 'mc:Fallback' || tag === 'w:moveFrom') {
      if (!selfClose) skipDepth += close ? -1 : 1;
      continue;
    }
    if (skipDepth) continue;
    const top = tables[tables.length - 1];
    switch (tag) {
      case 'w:t':
        inText = !close && !selfClose;
        break;
      case 'w:tab':
        if (!close) para += '\t';
        break;
      case 'w:br':
      case 'w:cr':
        if (!close) para += ' ';
        break;
      case 'w:p':
        if (!close && !selfClose) para = '';
        else if (close) {
          if (top) top.cell += (top.cell ? ' ' : '') + para.trim();
          else if (para.trim()) {
            paragraphs++;
            units.push({ page: ++seq, text: para, label: t('loc.para', { n: paragraphs }) });
          }
          para = '';
        }
        break;
      case 'w:tbl':
        if (!close) tables.push({ id: ++tableCount, row: 0, cells: [], cell: '' });
        else tables.pop();
        break;
      case 'w:tr':
        if (top && !close) {
          top.row++;
          top.cells = [];
        } else if (top && close) {
          const textRow = top.cells.join('\t');
          if (textRow.trim()) {
            units.push({ page: ++seq, text: textRow, label: t('loc.tableRow', { t: top.id, r: top.row }) });
          }
        }
        break;
      case 'w:tc':
        if (top && !close) top.cell = '';
        else if (top && close) top.cells.push(top.cell.trim());
        break;
    }
  }
  return { units, unit: 'para', paragraphs, tables: tableCount };
}

export async function parseDocx(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const { unzipSync, strFromU8 } = await import('fflate');
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer), { filter: (f) => f.name === 'word/document.xml' });
  } catch {
    // 加密的 docx 实际是 OLE 复合文件，不是 zip
    throw new UnsupportedDocError(isCfb(buffer) ? 'encrypted' : 'corrupt');
  }
  const doc = files['word/document.xml'];
  if (!doc) throw new UnsupportedDocError('corrupt');
  return parseDocxXml(strFromU8(doc));
}

// ---------------------------------------------------------------------------
// Word 97–2003：doc（OLE 复合文件 + 片段表）

function isCfb(buffer: ArrayBuffer): boolean {
  const b = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  return [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((x, i) => b[i] === x);
}

/** 删除域代码，只保留域结果：\x13 代码 \x14 结果 \x15（可嵌套，循环处理） */
function removeFields(raw: string): string {
  let s = raw;
  // 域：\x13 代码 \x14 结果 \x15，只保留结果；没有结果部分的域整个删除（可嵌套，循环处理）
  for (let prev = ''; prev !== s; ) {
    prev = s;
    s = s.replace(/\x13[^\x13\x14\x15]*\x14([^\x13\x14\x15]*)\x15/g, '$1').replace(/\x13[^\x13\x14\x15]*\x15/g, '');
  }
  return s.replace(/[\x13\x14\x15]/g, '');
}

/** 清理 Word 二进制文本中的控制字符：域代码、单元格标记、换行等 */
export function cleanWordText(raw: string): string {
  return removeFields(raw)
    .replace(/\x07/g, '\t') // 表格单元格结束标记
    .replace(/[\x0b\xa0]/g, ' ') // 手动换行、不间断空格
    .replace(/\x1e/g, '-') // 不间断连字符
    .replace(/[\x00-\x08\x0e-\x1f]/g, ''); // 图片、对象等占位符
}

/**
 * Word 97 文本中，表格每个单元格以 \x07 结束，每行末尾再有一个 \x07（行结束标记）。
 * 一行 N 个单元格 = N 段“内容\x07” + 一个空的“\x07”。找出使所有行都满足这一规律的 N，
 * 即可还原表格行（空单元格也能正确处理）；规律不成立（如合并单元格）时返回 null。
 * 最后一个 \x07 之后的文字是表格后面的正文段落。
 */
export function splitDocTable(chunk: string): { rows: string[][]; rest: string } | null {
  const tokens = chunk.split('\x07');
  const rest = tokens.pop() ?? '';
  for (let n = 1; n < tokens.length; n++) {
    if (tokens.length % (n + 1) !== 0) continue;
    let ok = true;
    for (let i = n; i < tokens.length; i += n + 1) {
      if (tokens[i].trim() !== '') {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const rows: string[][] = [];
    for (let i = 0; i < tokens.length; i += n + 1) rows.push(tokens.slice(i, i + n));
    return { rows, rest };
  }
  return null;
}

export async function parseDoc(buffer: ArrayBuffer): Promise<ParsedDocument> {
  if (!isCfb(buffer)) throw new UnsupportedDocError('corrupt');
  const CFB = await import('cfb');
  const container = CFB.read(new Uint8Array(buffer), { type: 'array' });
  const wordEntry = CFB.find(container, 'WordDocument');
  if (!wordEntry) throw new UnsupportedDocError('corrupt');
  const word = toBytes(wordEntry.content);
  const view = new DataView(word.buffer, word.byteOffset, word.byteLength);

  if (view.getUint16(0, true) !== 0xa5ec) throw new UnsupportedDocError('corrupt');
  const nFib = view.getUint16(2, true);
  if (nFib < 101) throw new UnsupportedDocError('oldWord');
  const flags = view.getUint16(0x0a, true);
  if (flags & 0x0100) throw new UnsupportedDocError('encrypted');
  const tableEntry = CFB.find(container, flags & 0x0200 ? '1Table' : '0Table');
  if (!tableEntry) throw new UnsupportedDocError('corrupt');
  const table = toBytes(tableEntry.content);
  const tview = new DataView(table.buffer, table.byteOffset, table.byteLength);

  // FIB：FibBase(32) + csw + fibRgW + cslw + fibRgLw + cbRgFcLcb + fibRgFcLcb
  const csw = view.getUint16(32, true);
  const lwStart = 32 + 2 + csw * 2 + 2;
  const cslw = view.getUint16(lwStart - 2, true);
  const ccpText = view.getInt32(lwStart + 3 * 4, true); // 正文字符数（不含页眉页脚、脚注）
  const fcLcbStart = lwStart + cslw * 4 + 2;
  const fcClx = view.getUint32(fcLcbStart + 33 * 8, true);
  const lcbClx = view.getUint32(fcLcbStart + 33 * 8 + 4, true);
  if (!lcbClx || fcClx + lcbClx > table.length) throw new UnsupportedDocError('corrupt');

  // Clx：若干 Prc（0x01）之后是 Pcdt（0x02）
  let pos = fcClx;
  const end = fcClx + lcbClx;
  while (pos < end && table[pos] === 0x01) pos += 3 + tview.getInt16(pos + 1, true);
  if (table[pos] !== 0x02) throw new UnsupportedDocError('corrupt');
  const lcb = tview.getUint32(pos + 1, true);
  const plc = pos + 5;
  const n = (lcb - 4) / 12;

  const cp1252 = new TextDecoder('windows-1252');
  const utf16 = new TextDecoder('utf-16le');
  let text = '';
  for (let i = 0; i < n; i++) {
    const cpStart = tview.getUint32(plc + i * 4, true);
    const cpEnd = Math.min(tview.getUint32(plc + (i + 1) * 4, true), ccpText);
    if (cpStart >= ccpText) break;
    const pcd = plc + (n + 1) * 4 + i * 8;
    const fcRaw = tview.getUint32(pcd + 2, true);
    const compressed = (fcRaw & 0x40000000) !== 0;
    const fc = fcRaw & 0x3fffffff;
    const len = cpEnd - cpStart;
    if (compressed) text += cp1252.decode(word.subarray(fc / 2, fc / 2 + len));
    else text += utf16.decode(word.subarray(fc, fc + len * 2));
  }

  const units: PageText[] = [];
  let paragraphs = 0;
  let tables = 0;
  let seq = 0;
  let prevWasTable = false;
  const addParagraph = (raw: string) => {
    const p = cleanWordText(raw);
    if (!p.trim()) return;
    paragraphs++;
    units.push({ page: ++seq, text: p, label: t('loc.para', { n: paragraphs }) });
  };

  for (const chunk of removeFields(text).split(/[\r\n\x0c]/)) {
    const table = chunk.includes('\x07') ? splitDocTable(chunk) : null;
    if (!table) {
      addParagraph(chunk);
      prevWasTable = false;
      continue;
    }
    if (!prevWasTable) tables++;
    table.rows.forEach((cells, r) => {
      const row = cells.map((c) => cleanWordText(c).trim()).join('\t');
      if (row.trim()) units.push({ page: ++seq, text: row, label: t('loc.tableRow', { t: tables, r: r + 1 }) });
    });
    prevWasTable = !table.rest.trim();
    addParagraph(table.rest);
  }
  return { units, unit: 'para', paragraphs, tables };
}

function toBytes(content: unknown): Uint8Array {
  if (content instanceof Uint8Array) return content;
  return Uint8Array.from(content as number[]);
}

// ---------------------------------------------------------------------------

export async function parseOffice(buffer: ArrayBuffer, kind: OfficeKind, name = ''): Promise<ParsedDocument> {
  switch (kind) {
    case 'csv':
      return parseCsvFile(buffer, name);
    case 'docx':
      return parseDocx(buffer);
    case 'doc':
      return parseDoc(buffer);
    default:
      return parseWorkbook(buffer, kind);
  }
}
