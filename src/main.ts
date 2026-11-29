import './style.css';
import {
  runTest,
  overallVerdict,
  digitFor,
  CONFORMITY_LABELS,
  MAD_THRESHOLDS,
  TEST_LABELS,
  type TestKind,
  type TestResult,
} from './benford';
import {
  extractNumbers,
  findDuplicates,
  DEFAULT_OPTIONS,
  EXCLUDE_LABELS,
  type ExtractOptions,
  type ExtractResult,
  type PageText,
  type ExcludeReason,
} from './extract';
import { renderChart } from './chart';
import { generateDemo } from './demo';
import { renderShareCard, STATUS_COLORS } from './card';
import { renderSharePanel } from './shareui';
import {
  encodeShare,
  decodeShare,
  shareText,
  challengeShareText,
  cleanTitle,
  RISK_LABELS,
  topSpikes,
} from './share';
import { evaluateChallenge, displayProbability, CHALLENGE_MIN } from './challenge';

// ---------------------------------------------------------------------------
// 状态

interface Source {
  name: string;
  pages: PageText[];
  likelyScanned: boolean;
}

const state = {
  source: null as Source | null,
  extract: null as ExtractResult | null,
  results: null as Record<TestKind, TestResult> | null,
  activeTest: 'first' as TestKind,
  selectedDigit: null as number | null,
  numbersShown: 200,
  /** 正在查看他人分享的结果（只有统计数据，没有原始数字） */
  shared: false,
  shareTitle: '',
};

const TEST_DESC: Record<TestKind, string> = {
  first: '每个数字的第一位有效数字（1–9）。本福特定律期望 1 开头约占 30.1%，9 开头约占 4.6%。',
  second: '每个数字的第二位有效数字（0–9），仅统计至少两位有效数字的数。期望分布较平缓，偏差往往反映凑整或舍入。',
  firstTwo: '前两位有效数字（10–99）。最灵敏的检验，可定位被“偏爱”的具体数字组合；需要较大的样本量（最好 1000 个以上）。',
};

// ---------------------------------------------------------------------------
// 工具函数

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const intFmt = (v: number) => v.toLocaleString('zh-CN');

function showError(msg: string | null): void {
  const e = $('error');
  e.hidden = !msg;
  e.textContent = msg ?? '';
}

function downloadCsv(filename: string, rows: (string | number)[][]): void {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  // 加 BOM，让 Excel 正确识别 UTF-8 中文
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 当前页面的基础网址（不含 # 片段），在任何部署地址下都适用 */
function siteUrl(): string {
  return `${location.origin}${location.pathname}`;
}

function siteLabel(): string {
  return `${location.host}${location.pathname}`.replace(/\/(index\.html)?$/, '');
}

function setLocalOnly(visible: boolean): void {
  document.querySelectorAll<HTMLElement>('.local-only').forEach((el) => (el.hidden = !visible));
  $('options-card').hidden = !visible;
  $('shared-banner').hidden = visible;
}

function baseName(): string {
  return (state.source?.name ?? 'benford').replace(/\.[^.]+$/, '');
}

// ---------------------------------------------------------------------------
// 选项

function readOptions(): ExtractOptions {
  const num = (id: string) => {
    const v = $<HTMLInputElement>(id).value.trim();
    return v === '' ? undefined : Number(v);
  };
  const checked = (id: string) => $<HTMLInputElement>(id).checked;
  return {
    minValue: num('opt-min') ?? DEFAULT_OPTIONS.minValue,
    pageFrom: num('opt-from'),
    pageTo: num('opt-to'),
    excludePercent: checked('opt-percent'),
    excludeYears: checked('opt-years'),
    excludeDates: checked('opt-dates'),
    amountsOnly: checked('opt-amounts'),
    dedupe: checked('opt-dedupe'),
  };
}

// ---------------------------------------------------------------------------
// 分析与渲染

function analyze(): void {
  if (!state.source) return;
  state.extract = extractNumbers(state.source.pages, readOptions());
  const sigs = state.extract.numbers.map((n) => n.sig);
  state.results = {
    first: runTest('first', sigs),
    second: runTest('second', sigs),
    firstTwo: runTest('firstTwo', sigs),
  };
  state.selectedDigit = null;
  state.numbersShown = 200;
  state.shared = false;
  if (location.hash.includes('r=')) history.replaceState(null, '', siteUrl());
  setLocalOnly(true);
  $('results').hidden = false;
  renderAll();
}

function renderAll(): void {
  renderVerdict();
  renderTiles();
  renderTest();
  if (!state.shared) {
    renderNumbers();
    renderDuplicates();
    renderExcluded();
  }
  renderShare();
}

function renderVerdict(): void {
  const results = state.results!;
  const v = overallVerdict(results);
  const icon = { insufficient: 'ℹ️', low: '✅', medium: '⚠️', high: '🚩' }[v.level];
  const label = { insufficient: '无法判断', low: '低风险', medium: '中等风险', high: '高风险' }[v.level];
  const scanned = state.source?.likelyScanned
    ? '<p class="warn">这个 PDF 几乎没有可提取的文字，可能是扫描件。请先用 OCR 工具转换为可搜索的 PDF 再分析。</p>'
    : '';
  const el = $('verdict');
  el.className = `card verdict verdict-${v.level}`;
  el.innerHTML = `
    <div class="verdict-head">
      <span class="status-pill status-${v.level}">${icon} ${label}</span>
      <span class="muted small">${escapeHtml(state.source!.name)}${state.shared ? '（分享的结果）' : ''}</span>
    </div>
    <h2>${v.title}</h2>
    ${scanned}
    <ul>${v.points.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`;
}

function madNote(r: TestResult): string {
  const label = CONFORMITY_LABELS[r.conformity];
  const weak = (r.conformity === 'marginal' || r.conformity === 'nonconformity') && !r.significantDeviation;
  return weak ? `${label}（可能为抽样误差）` : label;
}

function renderTiles(): void {
  const r = state.results!;
  const tile = (label: string, value: string, note = '') =>
    `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${
      note ? `<div class="tile-note">${note}</div>` : ''
    }</div>`;
  if (state.shared || !state.extract) {
    $('tiles').innerHTML = [
      tile('参与检验的数字', intFmt(r.first.n)),
      tile('首位数字 MAD', r.first.mad.toFixed(4), madNote(r.first)),
      tile('第二位 MAD', r.second.mad.toFixed(4), madNote(r.second)),
      tile('前两位 MAD', r.firstTwo.mad.toFixed(4), madNote(r.firstTwo)),
    ].join('');
    return;
  }
  const ex = state.extract;
  const excludedTotal = Object.values(ex.excluded).reduce((a, b) => a + b, 0);
  $('tiles').innerHTML = [
    tile('参与检验的数字', intFmt(ex.numbers.length)),
    tile('已排除', intFmt(excludedTotal), `共识别 ${intFmt(ex.totalCandidates)} 个`),
    tile('文档页数', intFmt(state.source!.pages.length)),
    tile('首位数字 MAD', r.first.mad.toFixed(4), madNote(r.first)),
    tile('前两位 MAD', r.firstTwo.mad.toFixed(4), madNote(r.firstTwo)),
  ].join('');
}

function renderTest(): void {
  const result = state.results![state.activeTest];
  $('test-desc').textContent = TEST_DESC[state.activeTest];

  renderChart($('chart'), result, {
    selected: state.selectedDigit,
    selectable: !state.shared,
    onSelect: (d) => {
      state.selectedDigit = d;
      state.numbersShown = 200;
      renderTest();
      renderNumbers();
      if (d !== null) $('numbers-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  });

  const [t1, t2, t3] = MAD_THRESHOLDS[result.kind];
  const pText = result.pValue < 0.0001 ? '< 0.0001' : result.pValue.toFixed(4);
  const ksOk = result.ks <= result.ksCritical;
  const sigCount = result.rows.filter((r) => r.significance > 0).length;
  $('stats').innerHTML = `
    <div class="stat">
      <div class="stat-label">MAD（平均绝对偏差）</div>
      <div class="stat-value">${result.mad.toFixed(4)}</div>
      <div class="stat-note"><span class="conf conf-${result.conformity}">${CONFORMITY_LABELS[result.conformity]}</span>
        阈值 ${t1} / ${t2} / ${t3}<br />随机波动参考值 ≈ ${result.expectedMad.toFixed(4)}</div>
    </div>
    <div class="stat">
      <div class="stat-label">卡方检验 χ²（自由度 ${result.df}）</div>
      <div class="stat-value">${result.chiSquare.toFixed(2)}</div>
      <div class="stat-note">p = ${pText}${result.pValue < 0.05 ? '，在 5% 水平上显著' : '，不显著'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">K-S 检验 D</div>
      <div class="stat-value">${result.ks.toFixed(4)}</div>
      <div class="stat-note">5% 临界值 ${result.ksCritical.toFixed(4)}，${ksOk ? '符合' : '不符合'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">显著偏离的数字位</div>
      <div class="stat-value">${sigCount} / ${result.rows.length}</div>
      <div class="stat-note">Z &gt; 1.96（样本量 n = ${intFmt(result.n)}）</div>
    </div>`;

  const sigLabel = (s: number, diff: number) =>
    s === 0 ? '' : `${s === 2 ? '⚠ 1%' : '△ 5%'} ${diff > 0 ? '偏多' : '偏少'}`;
  $('digit-table').innerHTML = `
    <thead><tr><th>数字</th><th>个数</th><th>实际比例</th><th>期望比例</th><th>差异</th><th>Z 值</th><th>显著性</th></tr></thead>
    <tbody>${result.rows
      .map(
        (r) => `<tr class="${r.significance === 2 ? 'row-flag' : ''}">
          <td>${r.digit}</td><td>${intFmt(r.count)}</td><td>${pct(r.actual)}</td><td>${pct(r.expected)}</td>
          <td>${r.diff >= 0 ? '+' : ''}${(r.diff * 100).toFixed(2)}</td><td>${r.z.toFixed(2)}</td>
          <td>${sigLabel(r.significance, r.diff)}</td></tr>`,
      )
      .join('')}</tbody>`;
}

function filteredNumbers() {
  const nums = state.extract!.numbers;
  if (state.selectedDigit === null) return nums;
  return nums.filter((n) => digitFor(state.activeTest, n.sig) === state.selectedDigit);
}

function renderNumbers(): void {
  const list = filteredNumbers();
  const shown = list.slice(0, state.numbersShown);
  $('numbers-title').textContent =
    state.selectedDigit === null
      ? `提取到的数字（${intFmt(list.length)}）`
      : `${TEST_LABELS[state.activeTest]}为 ${state.selectedDigit} 的数字（${intFmt(list.length)}）`;
  $('clear-filter').hidden = state.selectedDigit === null;
  $('numbers-table').innerHTML = `
    <thead><tr><th>页码</th><th>数字</th><th>上下文</th></tr></thead>
    <tbody>${shown
      .map((n) => {
        const ctx = escapeHtml(n.context).replace('【', '<mark>').replace('】', '</mark>');
        return `<tr><td>${n.page}</td><td class="num">${escapeHtml(n.raw)}</td><td class="ctx">${ctx}</td></tr>`;
      })
      .join('')}</tbody>`;
  const more = $('show-more');
  more.hidden = list.length <= state.numbersShown;
  more.textContent = `显示更多（还有 ${intFmt(list.length - shown.length)} 个）`;
}

function renderDuplicates(): void {
  const dups = findDuplicates(state.extract!.numbers);
  const total = state.extract!.numbers.length;
  $('dup-table').innerHTML =
    dups.length === 0
      ? '<tbody><tr><td class="muted">没有重复出现的数值。</td></tr></tbody>'
      : `<thead><tr><th>数值</th><th>出现次数</th><th>占比</th><th>所在页码</th></tr></thead>
        <tbody>${dups
          .map(
            (d) => `<tr><td class="num">${escapeHtml(d.raw)}</td><td>${d.count}</td><td>${pct(d.count / total)}</td>
              <td>${d.pages.slice(0, 12).join('、')}${d.pages.length > 12 ? '…' : ''}</td></tr>`,
          )
          .join('')}</tbody>`;
}

function renderExcluded(): void {
  const ex = state.extract!.excluded;
  const entries = (Object.keys(ex) as ExcludeReason[]).filter((k) => ex[k] > 0);
  $('excluded').innerHTML =
    entries.length === 0
      ? '<p class="muted">没有排除任何数字。</p>'
      : `<div class="chips">${entries
          .map((k) => `<span class="chip">${EXCLUDE_LABELS[k]} <b>${intFmt(ex[k])}</b></span>`)
          .join('')}</div>`;
}

// ---------------------------------------------------------------------------
// 分享

const PILL_COLORS = {
  insufficient: STATUS_COLORS.neutral,
  low: STATUS_COLORS.good,
  medium: STATUS_COLORS.warning,
  high: STATUS_COLORS.critical,
};

function renderShare(): void {
  const results = state.results!;
  const titleInput = $<HTMLInputElement>('share-title');
  if (document.activeElement !== titleInput) titleInput.value = state.shareTitle;
  const title = cleanTitle(state.shareTitle);
  const url = `${siteUrl()}#${encodeShare(title, results)}`;
  const v = overallVerdict(results);
  const spikes = topSpikes(results);
  renderSharePanel($('share-panel'), {
    url,
    title: `${title || '财报'}的本福特定律检测结果`,
    text: shareText(title, results, url),
    fileName: `${title || 'benford'}-本福特检测.png`,
    card: () =>
      renderShareCard({
        eyebrow: '本福特定律检测报告',
        title: title || '财报数字检测结果',
        pill: { text: RISK_LABELS[v.level], color: PILL_COLORS[v.level] },
        headline:
          v.level === 'high' && spikes.length ? `${v.title}；${spikes.join('、')} 开头的金额异常偏多` : v.title,
        first: results.first,
        stats: [
          { label: '参与检验的数字', value: intFmt(results.first.n) },
          { label: '首位数字 MAD', value: results.first.mad.toFixed(4) },
          { label: '前两位 MAD', value: results.firstTwo.mad.toFixed(4) },
        ],
        qrUrl: siteUrl(),
        qrCaption: '扫码检测你自己的财报',
        siteLabel: siteLabel(),
      }),
  });
}

/** 打开他人分享的链接：根据链接中的统计数据重建结果 */
function loadSharedFromHash(): boolean {
  const shared = decodeShare(location.hash);
  if (!shared) return false;
  state.shared = true;
  state.shareTitle = shared.title;
  state.source = { name: shared.title || '他人分享的检测结果', pages: [], likelyScanned: false };
  state.extract = null;
  state.results = shared.results;
  state.selectedDigit = null;
  setLocalOnly(false);
  $('results').hidden = false;
  document.title = `${shared.title ? `《${shared.title}》` : ''}本福特定律检测结果 - 本福特定律检查器`;
  renderAll();
  $('results').scrollIntoView({ block: 'start' });
  return true;
}

function exitShared(): void {
  state.shared = false;
  state.results = null;
  state.source = null;
  history.replaceState(null, '', siteUrl());
  $('results').hidden = true;
  setLocalOnly(true);
  $('input-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------------------------------------------------------------------------
// 小挑战：你能骗过本福特定律吗？

function countChallengeNumbers(): number {
  return evaluateChallenge($<HTMLTextAreaElement>('challenge-input').value).n;
}

function updateChallengeCount(): void {
  const n = countChallengeNumbers();
  const left = CHALLENGE_MIN - n;
  $('challenge-count').textContent = left > 0 ? `已输入 ${n} 个数字，还差 ${left} 个` : `已输入 ${n} 个数字 ✓`;
}

function runChallenge(): void {
  const r = evaluateChallenge($<HTMLTextAreaElement>('challenge-input').value);
  const box = $('challenge-result');
  if (r.tooFew) {
    box.hidden = false;
    box.innerHTML = `<p class="error">至少需要 ${CHALLENGE_MIN} 个数字，目前只识别到 ${r.n} 个。</p>`;
    return;
  }
  const prob = displayProbability(r.realProbability);
  const ones = pct(r.onesShare, 1);
  const fav = r.favoriteDigit
    ? `以 ${r.favoriteDigit} 开头的数字明显偏多，这是编数字时常见的“偏爱”。`
    : '';
  box.hidden = false;
  box.innerHTML = `
    <div class="challenge-verdict ${r.caught ? 'caught' : 'passed'}">
      <span class="status-pill ${r.caught ? 'status-high' : 'status-low'}">${r.caught ? '🔍 被识破了' : '🎉 骗过了'}</span>
      <div class="challenge-prob"><span class="prob-value">${prob}%</span><span class="muted">像真实数据的概率</span></div>
    </div>
    <p>你的 ${r.n} 个数字中，以 1 开头的占 <b>${ones}</b>，而真实的财务数据约为 <b>30.1%</b>。${fav}
    ${r.caught ? '人凭感觉编数字时，往往让各个数字出现得过于均匀。' : '不错！不过样本少时也可能是运气，试试再多编一些？'}</p>
    <div class="legend">
      <span><span class="swatch swatch-bar"></span>你编的数字</span>
      <span><span class="swatch swatch-line"></span>本福特期望分布</span>
    </div>
    <div class="chart" id="challenge-chart"></div>
    <p class="muted small">判定方法：比较你的首位数字分布更像本福特分布还是均匀分布（似然比）。仅为趣味演示。</p>
    <h3 class="share-heading">晒一晒，看朋友能不能骗过它</h3>
    <div id="challenge-share"></div>`;
  renderChart($('challenge-chart'), r.first, { selected: null, selectable: false, onSelect: () => {} });

  const url = `${siteUrl()}#challenge`;
  renderSharePanel($('challenge-share'), {
    url,
    title: '你能骗过本福特定律吗？',
    text: challengeShareText({ n: r.n, caught: r.caught }, url),
    fileName: 'benford-挑战结果.png',
    card: () =>
      renderShareCard({
        eyebrow: '本福特定律挑战',
        title: `我凭感觉编了 ${r.n} 个“财报数字”`,
        pill: r.caught
          ? { text: '被本福特定律识破了', color: STATUS_COLORS.critical }
          : { text: '骗过了本福特定律', color: STATUS_COLORS.good },
        headline: `以 1 开头的数字占 ${ones}，真实财务数据约为 30.1%`,
        first: r.first,
        stats: [
          { label: '编造的数字', value: String(r.n) },
          { label: '像真实数据的概率', value: `${prob}%` },
          { label: '1 开头占比', value: ones },
        ],
        qrUrl: url,
        qrCaption: '扫码挑战：你能骗过它吗？',
        siteLabel: siteLabel(),
      }),
  });
}

// ---------------------------------------------------------------------------
// 数据源

function loadSource(source: Source): void {
  state.source = source;
  state.shareTitle = source.name.startsWith('示例') ? source.name : source.name.replace(/\.[^.]+$/, '');
  showError(null);
  analyze();
  $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleFile(file: File): Promise<void> {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showError('请选择 PDF 文件。');
    return;
  }
  const progress = $('progress');
  const fill = $('progress-fill');
  const text = $('progress-text');
  progress.hidden = false;
  fill.style.width = '0%';
  text.textContent = '正在读取文件…';
  showError(null);
  try {
    // 按需加载 PDF.js，减小首屏体积
    const { extractPdfText } = await import('./pdf');
    const data = await file.arrayBuffer();
    const res = await extractPdfText(data, (done, total) => {
      fill.style.width = `${(done / total) * 100}%`;
      text.textContent = `正在解析第 ${done} / ${total} 页…`;
    });
    progress.hidden = true;
    loadSource({ name: file.name, pages: res.pages, likelyScanned: res.likelyScanned });
  } catch (err) {
    progress.hidden = true;
    const msg = err instanceof Error ? err.message : String(err);
    showError(
      /password/i.test(msg) ? '该 PDF 有密码保护，暂不支持。' : `无法解析该 PDF：${msg}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 事件绑定

function bindTabs(attr: string, onChange: (key: string) => void): void {
  const tabs = document.querySelectorAll<HTMLButtonElement>(`[${attr}]`);
  tabs.forEach((tab) =>
    tab.addEventListener('click', () => {
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      onChange(tab.getAttribute(attr)!);
    }),
  );
}

bindTabs('data-input-tab', (key) => {
  document.querySelectorAll<HTMLElement>('[data-input-panel]').forEach((p) => {
    p.hidden = p.dataset.inputPanel !== key;
  });
});

bindTabs('data-test', (key) => {
  state.activeTest = key as TestKind;
  state.selectedDigit = null;
  state.numbersShown = 200;
  if (state.results) {
    renderTest();
    renderNumbers();
  }
});

const fileInput = $<HTMLInputElement>('file-input');
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void handleFile(f);
  fileInput.value = '';
});

const dropzone = $('dropzone');
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragging');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragging');
  const f = e.dataTransfer?.files[0];
  if (f) void handleFile(f);
});

$('text-analyze').addEventListener('click', () => {
  const text = $<HTMLTextAreaElement>('text-input').value;
  if (!text.trim()) {
    showError('请先粘贴文本。');
    return;
  }
  loadSource({ name: '粘贴的文本', pages: [{ page: 1, text }], likelyScanned: false });
});

$('demo-natural').addEventListener('click', () =>
  loadSource({ name: '示例：自然数据', pages: generateDemo('natural'), likelyScanned: false }),
);
$('demo-fabricated').addEventListener('click', () =>
  loadSource({ name: '示例：编造数据', pages: generateDemo('fabricated'), likelyScanned: false }),
);

document
  .querySelectorAll<HTMLInputElement>('#options-card input')
  .forEach((input) => input.addEventListener('change', () => analyze()));

$('clear-filter').addEventListener('click', () => {
  state.selectedDigit = null;
  renderTest();
  renderNumbers();
});

$('show-more').addEventListener('click', () => {
  state.numbersShown += 500;
  renderNumbers();
});

$('export-numbers').addEventListener('click', () => {
  if (!state.extract) return;
  downloadCsv(`${baseName()}-数字.csv`, [
    ['页码', '原文', '数值', '首位', '第二位', '前两位', '上下文'],
    ...state.extract.numbers.map((n) => [
      n.page,
      n.raw,
      n.value,
      digitFor('first', n.sig) ?? '',
      digitFor('second', n.sig) ?? '',
      digitFor('firstTwo', n.sig) ?? '',
      n.context,
    ]),
  ]);
});

$('export-digits').addEventListener('click', () => {
  if (!state.results) return;
  const rows: (string | number)[][] = [['检验', '数字', '个数', '实际比例', '期望比例', 'Z 值', '显著性']];
  for (const kind of ['first', 'second', 'firstTwo'] as TestKind[]) {
    for (const r of state.results[kind].rows) {
      rows.push([
        TEST_LABELS[kind],
        r.digit,
        r.count,
        r.actual.toFixed(6),
        r.expected.toFixed(6),
        r.z.toFixed(3),
        r.significance === 2 ? '1%' : r.significance === 1 ? '5%' : '',
      ]);
    }
  }
  rows.push([]);
  rows.push(['检验', '样本量', 'MAD', '符合度', '卡方', 'p 值', 'K-S D']);
  for (const kind of ['first', 'second', 'firstTwo'] as TestKind[]) {
    const r = state.results[kind];
    rows.push([TEST_LABELS[kind], r.n, r.mad.toFixed(5), CONFORMITY_LABELS[r.conformity], r.chiSquare.toFixed(3), r.pValue.toExponential(3), r.ks.toFixed(5)]);
  }
  downloadCsv(`${baseName()}-本福特检验.csv`, rows);
});

$('share-title').addEventListener('input', (e) => {
  state.shareTitle = (e.target as HTMLInputElement).value;
  if (state.results) renderShare();
});

$('shared-exit').addEventListener('click', exitShared);

$('challenge-input').addEventListener('input', updateChallengeCount);
$('challenge-go').addEventListener('click', runChallenge);

window.addEventListener('hashchange', () => loadSharedFromHash());
loadSharedFromHash();

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (state.results) renderTest();
    if (!$('challenge-result').hidden && countChallengeNumbers() >= CHALLENGE_MIN) runChallenge();
  }, 150);
});
