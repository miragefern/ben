import './style.css';
import {
  runTest,
  runTestFromCounts,
  overallVerdict,
  digitFor,
  conformityLabel,
  MAD_THRESHOLDS,
  testLabel,
  type TestKind,
  type TestResult,
  type Standard,
  type DocInfo,
} from './benford';
import { BENCHMARK } from './benchmark';
import {
  extractNumbers,
  findDuplicates,
  looksLikeFinancialReport,
  detectDocInfo,
  DEFAULT_OPTIONS,
  excludeLabel,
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
  riskLabel,
  topSpikes,
} from './share';
import { evaluateChallenge, displayProbability, CHALLENGE_MIN } from './challenge';
import { textKind, parseTextFile, textToLines, NotTextError } from './textfile';
import { officeKind, parseOffice, UnsupportedDocError, type ParsedDocument } from './office';
import { t, setLang, detectLang, fmtInt, joinList, getLang, type Lang, type Key } from './i18n';

setLang(detectLang(document.documentElement.lang));

// ---------------------------------------------------------------------------
// 状态

interface Source {
  name: string;
  pages: PageText[];
  likelyScanned: boolean;
  isSample?: boolean;
  /** 文字编码无法识别、已跳过的页码（PDF） */
  garbledPages?: number[];
  /** 定位单位：PDF 按页，TXT / Markdown / 粘贴文本按行，表格按单元格，Word 按段落 / 表格行 */
  unit?: Unit;
  /** 结果卡片中“文档规模”一栏 */
  stat?: { label: string; value: string; note?: string };
}

type Unit = 'page' | 'line' | 'cell' | 'para';

const UNIT_INFO: Record<Unit, { th: Key; ths: Key; from?: Key; to?: Key }> = {
  page: { th: 'th.page', ths: 'th.pages', from: 'opt.fromPage', to: 'opt.toPage' },
  line: { th: 'th.line', ths: 'th.lines', from: 'opt.fromLine', to: 'opt.toLine' },
  cell: { th: 'th.cell', ths: 'th.cells', from: 'opt.fromRow', to: 'opt.toRow' },
  // Word 文档没有可靠的页码，不提供范围筛选
  para: { th: 'th.location', ths: 'th.locations' },
};

const unitInfo = () => UNIT_INFO[state.source?.unit ?? 'page'];

/** 范围筛选的标签随定位单位变化（起始页 / 起始行）；Word 文档隐藏范围筛选 */
function updateUnitLabels(): void {
  const info = unitInfo();
  for (const [id, key] of [
    ['opt-from', info.from],
    ['opt-to', info.to],
  ] as const) {
    const label = $(`${id}-label`);
    label.closest<HTMLElement>('.opt')!.hidden = !key;
    if (key) label.textContent = t(key);
    else $<HTMLInputElement>(id).value = '';
  }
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
  /** 检测标准：财务报告（与 A 股季报基准对比）或明细数据（Nigrini 阈值） */
  standard: 'report' as Standard,
  /** 报告类型与语言，决定与哪类报告对比 */
  doc: undefined as DocInfo | undefined,
};


// ---------------------------------------------------------------------------
// 工具函数

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const intFmt = fmtInt;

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
  // 分享的结果没有原始数字：隐藏“数字明细”“重复与排除”标签和筛选条件
  document.querySelectorAll<HTMLElement>('.local-only').forEach((el) => (el.hidden = !visible));
  $('options-card').hidden = !visible;
  $('shared-banner').hidden = visible;
  if (!visible) showResultTab('overview');
}

// ---------------------------------------------------------------------------
// 页面标签：检测文件 / 财报实测 / 小挑战 / 原理与方法 / 常见问题
// 所有内容都在 HTML 中（便于搜索引擎收录），标签只切换显示，并与网址 # 同步

let currentPanel = 'analyze';

function showPanel(id: string): void {
  document.querySelectorAll<HTMLElement>('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === id);
    // 只在切换标签时播放淡入动画，首次打开页面时不播放
    if (p.id === id && id !== currentPanel) {
      p.classList.remove('entering');
      void p.offsetWidth;
      p.classList.add('entering');
    }
  });
  currentPanel = id;
  document.querySelectorAll<HTMLAnchorElement>('.main-tab').forEach((a) => {
    const on = a.getAttribute('href') === `#${id}`;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
  if (id === 'benchmark') renderBenchmarkChart();
}

/** 根据 # 打开对应标签；# 指向标签内的某个小节时，打开标签后滚动到该小节 */
function routeHash(): void {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (!hash || hash.includes('r=')) {
    showPanel('analyze');
    return;
  }
  const target = document.getElementById(hash);
  const panel = target?.closest<HTMLElement>('.tab-panel');
  if (!target || !panel) return;
  showPanel(panel.id);
  requestAnimationFrame(() => {
    if (target === panel) scrollToTabs();
    else target.scrollIntoView({ block: 'start' });
  });
}

/** 切换标签后，让标签栏回到可见位置（不在页面中间突然跳到别处） */
function scrollToTabs(): void {
  const nav = document.querySelector<HTMLElement>('.main-tabs');
  if (!nav) return;
  const top = nav.getBoundingClientRect().top + window.scrollY;
  if (window.scrollY > top) window.scrollTo({ top });
}

// 页内链接指向其他标签中的内容时，先切换标签
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]');
  if (!a || a.closest('.lang-switch')) return;
  const id = a.getAttribute('href')!.slice(1);
  const target = id ? document.getElementById(id) : null;
  if (!target?.closest('.tab-panel')) return;
  e.preventDefault();
  if (location.hash !== `#${id}`) history.pushState(null, '', `#${id}`);
  routeHash();
});

// ---------------------------------------------------------------------------
// 结果子标签：分布对比 / 数字明细 / 重复与排除 / 分享结果

function showResultTab(key: string): void {
  document.querySelectorAll<HTMLButtonElement>('[data-result-tab]').forEach((b) => {
    const on = b.dataset.resultTab === key;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll<HTMLElement>('[data-result-panel]').forEach((p) => (p.hidden = p.dataset.resultPanel !== key));
  // 隐藏状态下绘制的图表宽度不准，切回时重绘
  if (key === 'overview' && state.results) renderTest();
}

// ---------------------------------------------------------------------------
// 财报实测：同类报告合计的首位数字分布

let benchClass: 'quarterly' | 'annual' | 'foreignAnnual' = 'quarterly';

function renderBenchmarkChart(): void {
  const sm = BENCHMARK[benchClass].summary;
  const el = document.getElementById('bench-chart');
  if (!sm || !el || !el.closest('.tab-panel.active')) return;
  const counts = new Map(sm.pooledFirst.map((c, i) => [i + 1, c] as [number, number]));
  renderChart(el, runTestFromCounts('first', counts), { selected: null, selectable: false, marks: false, onSelect: () => {} });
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
  showPanel('analyze');
  $('results').hidden = false;
  showResultTab('overview');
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
  const v = overallVerdict(results, state.standard, BENCHMARK, state.doc);
  const icon = { insufficient: 'ℹ️', low: '✅', medium: '🔎', high: '⚠️' }[v.level];
  const label = riskLabel(v.level);
  const garbled = state.source?.garbledPages ?? [];
  const scanned = state.source?.likelyScanned
    ? `<p class="warn">${t('ui.scanned')}</p>`
    : garbled.length && garbled.length >= state.source!.pages.length / 2
      ? `<p class="warn">${t('ui.garbledAll')}</p>`
      : garbled.length
        ? `<p class="warn">${t('ui.garbled', { n: garbled.length, pages: joinList(garbled.slice(0, 20)) + (garbled.length > 20 ? '…' : '') })}</p>`
        : '';
  const el = $('verdict');
  el.className = `card verdict verdict-${v.level}`;
  el.innerHTML = `
    <div class="verdict-head">
      <span class="status-pill status-${v.level}">${icon} ${label}</span>
      <span class="muted small">${escapeHtml(state.source!.name)}${state.shared ? t('ui.sharedSuffix') : ''}</span>
    </div>
    <h2>${v.title}</h2>
    ${scanned}
    <ul>${v.points.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`;
}

function madNote(r: TestResult): string {
  const label = conformityLabel(r.conformity);
  const weak = (r.conformity === 'marginal' || r.conformity === 'nonconformity') && !r.significantDeviation;
  return weak ? t('ui.maybeNoise', { label }) : label;
}

function renderTiles(): void {
  const r = state.results!;
  const tile = (label: string, value: string, note = '') =>
    `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${
      note ? `<div class="tile-note">${note}</div>` : ''
    }</div>`;
  if (state.shared || !state.extract) {
    $('tiles').innerHTML = [
      tile(t('tile.numbers'), intFmt(r.first.n)),
      tile(t('tile.firstMad'), r.first.mad.toFixed(4), madNote(r.first)),
      tile(t('tile.secondMad'), r.second.mad.toFixed(4), madNote(r.second)),
      tile(t('tile.firstTwoMad'), r.firstTwo.mad.toFixed(4), madNote(r.firstTwo)),
    ].join('');
    return;
  }
  const ex = state.extract;
  const excludedTotal = Object.values(ex.excluded).reduce((a, b) => a + b, 0);
  $('tiles').innerHTML = [
    tile(t('tile.numbers'), intFmt(ex.numbers.length)),
    tile(t('tile.excluded'), intFmt(excludedTotal), t('tile.found', { n: intFmt(ex.totalCandidates) })),
    state.source!.stat
      ? tile(state.source!.stat.label, state.source!.stat.value, state.source!.stat.note)
      : tile(t('tile.pages'), intFmt(state.source!.pages.length)),
    tile(t('tile.firstMad'), r.first.mad.toFixed(4), madNote(r.first)),
    tile(t('tile.firstTwoMad'), r.firstTwo.mad.toFixed(4), madNote(r.firstTwo)),
  ].join('');
}

function renderTest(): void {
  const result = state.results![state.activeTest];
  $('test-desc').textContent = t(`desc.${state.activeTest}`);

  renderChart($('chart'), result, {
    selected: state.selectedDigit,
    selectable: !state.shared,
    onSelect: (d) => {
      state.selectedDigit = d;
      state.numbersShown = 200;
      renderTest();
      renderNumbers();
      if (d !== null) {
        showResultTab('numbers');
        document.querySelector('.result-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
  });

  const [t1, t2, t3] = MAD_THRESHOLDS[result.kind];
  const pText = result.pValue < 0.0001 ? '< 0.0001' : result.pValue.toFixed(4);
  const ksOk = result.ks <= result.ksCritical;
  const sigCount = result.rows.filter((r) => r.significance > 0).length;
  $('stats').innerHTML = `
    <div class="stat">
      <div class="stat-label">${t('stat.mad')}</div>
      <div class="stat-value">${result.mad.toFixed(4)}</div>
      <div class="stat-note"><span class="conf conf-${result.conformity}">${conformityLabel(result.conformity)}</span>
        ${t('stat.thresholds', { a: t1, b: t2, c: t3 })}<br />${t('stat.noise', { v: result.expectedMad.toFixed(4) })}</div>
    </div>
    <div class="stat">
      <div class="stat-label">${t('stat.chi', { df: result.df })}</div>
      <div class="stat-value">${result.chiSquare.toFixed(2)}</div>
      <div class="stat-note">p = ${pText}${t(result.pValue < 0.05 ? 'stat.sig5' : 'stat.notSig')}</div>
    </div>
    <div class="stat">
      <div class="stat-label">${t('stat.ks')}</div>
      <div class="stat-value">${result.ks.toFixed(4)}</div>
      <div class="stat-note">${t('stat.ksNote', { c: result.ksCritical.toFixed(4), ok: t(ksOk ? 'stat.ksOk' : 'stat.ksBad') })}</div>
    </div>
    <div class="stat">
      <div class="stat-label">${t('stat.sigDigits')}</div>
      <div class="stat-value">${sigCount} / ${result.rows.length}</div>
      <div class="stat-note">${t('stat.sigNote', { n: intFmt(result.n) })}</div>
    </div>`;

  const sigLabel = (s: number, diff: number) =>
    s === 0 ? '' : `${s === 2 ? '⚠ 1%' : '△ 5%'} ${t(diff > 0 ? 'sig.over' : 'sig.under')}`;
  const heads = (['th.digit', 'th.count', 'th.actual', 'th.expected', 'th.diff', 'th.z', 'th.sig'] as const)
    .map((k) => `<th>${t(k)}</th>`)
    .join('');
  $('digit-table').innerHTML = `
    <thead><tr>${heads}</tr></thead>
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
      ? t('numbers.all', { n: intFmt(list.length) })
      : t('numbers.filtered', { test: testLabel(state.activeTest), d: state.selectedDigit, n: intFmt(list.length) });
  $('clear-filter').hidden = state.selectedDigit === null;
  $('numbers-table').innerHTML = `
    <thead><tr><th>${t(unitInfo().th)}</th><th>${t('th.number')}</th><th>${t('th.context')}</th></tr></thead>
    <tbody>${shown
      .map((n) => {
        const ctx = escapeHtml(n.context).replace('【', '<mark>').replace('】', '</mark>');
        return `<tr><td class="loc">${escapeHtml(n.loc)}</td><td class="num">${escapeHtml(n.raw)}</td><td class="ctx">${ctx}</td></tr>`;
      })
      .join('')}</tbody>`;
  const more = $('show-more');
  more.hidden = list.length <= state.numbersShown;
  more.textContent = t('numbers.more', { n: intFmt(list.length - shown.length) });
}

function renderDuplicates(): void {
  // 用去重之前的全部数字统计重复情况
  const dups = findDuplicates(state.extract!.all);
  const total = state.extract!.all.length;
  $('dup-table').innerHTML =
    dups.length === 0
      ? `<tbody><tr><td class="muted">${t('dups.none')}</td></tr></tbody>`
      : `<thead><tr><th>${t('th.value')}</th><th>${t('th.times')}</th><th>${t('th.share')}</th><th>${t(unitInfo().ths)}</th></tr></thead>
        <tbody>${dups
          .map(
            (d) => `<tr><td class="num">${escapeHtml(d.raw)}</td><td>${d.count}</td><td>${pct(d.count / total)}</td>
              <td>${escapeHtml(joinList(d.locs.slice(0, 12)))}${d.locs.length > 12 ? '…' : ''}</td></tr>`,
          )
          .join('')}</tbody>`;
}

function renderExcluded(): void {
  const ex = state.extract!.excluded;
  const entries = (Object.keys(ex) as ExcludeReason[]).filter((k) => ex[k] > 0);
  $('excluded').innerHTML =
    entries.length === 0
      ? `<p class="muted">${t('excluded.none')}</p>`
      : `<div class="chips">${entries
          .map((k) => `<span class="chip">${excludeLabel(k)} <b>${intFmt(ex[k])}</b></span>`)
          .join('')}</div>`;
}

// ---------------------------------------------------------------------------
// 分享

const PILL_COLORS = {
  insufficient: STATUS_COLORS.neutral,
  low: STATUS_COLORS.good,
  medium: STATUS_COLORS.warning,
  high: STATUS_COLORS.serious,
};

function renderShare(): void {
  const results = state.results!;
  const titleInput = $<HTMLInputElement>('share-title');
  if (document.activeElement !== titleInput) titleInput.value = state.shareTitle;
  const title = cleanTitle(state.shareTitle);
  const url = `${siteUrl()}#${encodeShare(title, results, state.standard, state.doc)}`;
  const v = overallVerdict(results, state.standard, BENCHMARK, state.doc);
  const spikes = topSpikes(results);
  renderSharePanel($('share-panel'), {
    url,
    invitationUrl: siteUrl(),
    title: t('share.resultTitle', { t: title || t('share.resultTitleDefault') }),
    text: shareText(title, results, url, state.standard, BENCHMARK, state.doc),
    fileName: t('share.fileName', { t: title || 'benford' }),
    card: () =>
      renderShareCard({
        eyebrow: t('card.eyebrow'),
        title: title || t('card.titleDefault'),
        pill: { text: riskLabel(v.level), color: PILL_COLORS[v.level] },
        headline:
          v.level === 'high' && spikes.length ? t('card.spikes', { title: v.title, list: joinList(spikes) }) : v.title,
        first: results.first,
        stats: [
          { label: t('tile.numbers'), value: intFmt(results.first.n) },
          { label: t('tile.firstMad'), value: results.first.mad.toFixed(4) },
          { label: t('tile.firstTwoMad'), value: results.firstTwo.mad.toFixed(4) },
        ],
        qrUrl: siteUrl(),
        qrCaption: t('card.qr'),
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
  state.source = { name: shared.title || t('shared.name'), pages: [], likelyScanned: false };
  state.extract = null;
  state.results = shared.results;
  state.doc = shared.doc;
  setStandard(shared.standard);
  state.selectedDigit = null;
  setLocalOnly(false);
  showPanel('analyze');
  $('results').hidden = false;
  document.title = t('shared.docTitle', { t: shared.title ? `${t('share.subject', { t: shared.title })} ` : '' });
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
  $('challenge-count').textContent = left > 0 ? t('ch.count', { n, left }) : t('ch.countOk', { n });
}

function runChallenge(): void {
  const r = evaluateChallenge($<HTMLTextAreaElement>('challenge-input').value);
  const box = $('challenge-result');
  if (r.tooFew) {
    box.hidden = false;
    box.innerHTML = `<p class="error">${t('ch.tooFew', { min: CHALLENGE_MIN, n: r.n })}</p>`;
    return;
  }
  const prob = displayProbability(r.realProbability);
  const ones = pct(r.onesShare, 1);
  const fav = r.favoriteDigit ? t('ch.fav', { d: r.favoriteDigit }) : '';
  box.hidden = false;
  box.innerHTML = `
    <div class="challenge-verdict ${r.caught ? 'caught' : 'passed'}">
      <span class="status-pill ${r.caught ? 'status-high' : 'status-low'}">${t(r.caught ? 'ch.caught' : 'ch.passed')}</span>
      <div class="challenge-prob"><span class="prob-value">${prob}%</span><span class="muted">${t('ch.probLabel')}</span></div>
    </div>
    <p>${t('ch.summary', { n: r.n, ones })} ${fav}
    ${t(r.caught ? 'ch.caughtTip' : 'ch.passedTip')}</p>
    <div class="legend">
      <span><span class="swatch swatch-bar"></span>${t('ch.legendYours')}</span>
      <span><span class="swatch swatch-line"></span>${t('ch.legendExpected')}</span>
    </div>
    <div class="chart" id="challenge-chart"></div>
    <p class="muted small">${t('ch.method')}</p>
    <h3 class="share-heading">${t('ch.shareHeading')}</h3>
    <div id="challenge-share"></div>`;
  renderChart($('challenge-chart'), r.first, { selected: null, selectable: false, onSelect: () => {} });

  const url = `${siteUrl()}#challenge`;
  renderSharePanel($('challenge-share'), {
    url,
    title: t('ch.shareTitle'),
    text: challengeShareText({ n: r.n, caught: r.caught }, url),
    fileName: t('ch.fileName'),
    card: () =>
      renderShareCard({
        eyebrow: t('ch.eyebrow'),
        title: t('ch.cardTitle', { n: r.n }),
        pill: r.caught
          ? { text: t('ch.pillCaught'), color: STATUS_COLORS.serious }
          : { text: t('ch.pillPassed'), color: STATUS_COLORS.good },
        headline: t('ch.headline', { ones }),
        first: r.first,
        stats: [
          { label: t('ch.statN'), value: String(r.n) },
          { label: t('ch.probLabel'), value: `${prob}%` },
          { label: t('ch.statOnes'), value: ones },
        ],
        qrUrl: url,
        qrCaption: t('ch.qr'),
        siteLabel: siteLabel(),
      }),
  });
}

// ---------------------------------------------------------------------------
// 数据源

function setStandard(standard: Standard): void {
  state.standard = standard;
  $<HTMLSelectElement>('opt-standard').value = standard;
}

function loadSource(source: Source): void {
  state.source = source;
  // 内容像财务报告（且不是逐条明细的表格数据）时与 A 股定期报告对比，其他数据用通用标准
  setStandard(source.unit !== 'cell' && looksLikeFinancialReport(source.pages) ? 'report' : 'ledger');
  state.doc = detectDocInfo(source.pages);
  // 报告类文件（PDF、Word、文本）默认相同数值只计一次；Excel / CSV 多为明细数据，重复金额本身有意义，默认不去重
  $<HTMLInputElement>('opt-dedupe').checked = source.unit !== 'cell';
  updateUnitLabels();
  state.shareTitle = source.isSample ? source.name : source.name.replace(/\.[^.]+$/, '');
  showError(null);
  analyze();
  $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** 文档规模：工作表数 / 数据行数 / 段落数 */
function docStat(doc: ParsedDocument): NonNullable<Source['stat']> {
  if (doc.unit === 'cell') {
    if (doc.sheets !== undefined) {
      return { label: t('tile.sheets'), value: intFmt(doc.sheets), note: t('tile.rows', { n: intFmt(doc.rows ?? 0) }) };
    }
    return {
      label: t('tile.dataRows'),
      value: intFmt(doc.rows ?? 0),
      note: doc.encoding ? t('tile.encoding', { e: doc.encoding }) : undefined,
    };
  }
  return {
    label: t('tile.paragraphs'),
    value: intFmt(doc.paragraphs ?? 0),
    note: doc.tables ? t('tile.tables', { n: doc.tables }) : undefined,
  };
}

async function handleFile(file: File): Promise<void> {
  const kind = textKind(file.name, file.type);
  if (kind) {
    showError(null);
    try {
      const parsed = parseTextFile(await file.arrayBuffer(), kind);
      loadSource({
        name: file.name,
        pages: parsed.units,
        likelyScanned: false,
        unit: 'line',
        stat: {
          label: t('tile.lines'),
          value: intFmt(parsed.lineCount),
          note: t('tile.encoding', { e: parsed.encoding }),
        },
      });
    } catch (err) {
      showError(err instanceof NotTextError ? t('err.binary') : t('err.parse', { msg: String(err) }));
    }
    return;
  }

  const office = officeKind(file.name, file.type);
  if (office) {
    const progress = $('progress');
    progress.hidden = false;
    $('progress-fill').style.width = '100%';
    $('progress-text').textContent = t('progress.parsing');
    showError(null);
    try {
      const doc = await parseOffice(await file.arrayBuffer(), office, file.name);
      progress.hidden = true;
      loadSource({ name: file.name, pages: doc.units, likelyScanned: false, unit: doc.unit, stat: docStat(doc) });
    } catch (err) {
      progress.hidden = true;
      if (err instanceof UnsupportedDocError) {
        showError(t(err.reason === 'encrypted' ? 'err.encrypted' : err.reason === 'oldWord' ? 'err.oldWord' : 'err.corrupt'));
      } else if (err instanceof NotTextError) {
        showError(t('err.binary'));
      } else {
        showError(t('err.parse', { msg: err instanceof Error ? err.message : String(err) }));
      }
    }
    return;
  }
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showError(t('err.notPdf'));
    return;
  }
  const progress = $('progress');
  const fill = $('progress-fill');
  const text = $('progress-text');
  progress.hidden = false;
  fill.style.width = '0%';
  text.textContent = t('progress.reading');
  showError(null);
  try {
    // 按需加载 PDF.js，减小首屏体积
    const { extractPdfText } = await import('./pdf');
    const data = await file.arrayBuffer();
    const res = await extractPdfText(data, (done, total) => {
      fill.style.width = `${(done / total) * 100}%`;
      text.textContent = t('progress.page', { done, total });
    });
    progress.hidden = true;
    loadSource({
      name: file.name,
      pages: res.pages,
      likelyScanned: res.likelyScanned,
      garbledPages: res.garbledPages,
      unit: 'page',
      stat: { label: t('tile.pages'), value: intFmt(res.pageCount) },
    });
  } catch (err) {
    progress.hidden = true;
    const msg = err instanceof Error ? err.message : String(err);
    showError(
      /password/i.test(msg) ? t('err.password') : t('err.parse', { msg }),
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
    showError(t('err.emptyText'));
    return;
  }
  loadSource({
    name: t('src.pasted'),
    pages: textToLines(text, 'txt'),
    likelyScanned: false,
    unit: 'line',
    stat: { label: t('tile.lines'), value: intFmt(text.split(/\r\n|\r|\n/).length) },
  });
});

$('demo-natural').addEventListener('click', () =>
  loadSource({ name: t('src.demoNatural'), pages: generateDemo('natural'), likelyScanned: false, isSample: true }),
);
$('demo-fabricated').addEventListener('click', () =>
  loadSource({ name: t('src.demoFabricated'), pages: generateDemo('fabricated'), likelyScanned: false, isSample: true }),
);

document
  .querySelectorAll<HTMLInputElement>('#options-card input')
  .forEach((input) => input.addEventListener('change', () => analyze()));

// 切换检测标准只影响结论，不需要重新提取数字
$<HTMLSelectElement>('opt-standard').addEventListener('change', (e) => {
  state.standard = (e.target as HTMLSelectElement).value as Standard;
  if (state.results) {
    renderVerdict();
    renderShare();
  }
});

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
  downloadCsv(t('csv.numbersFile', { t: baseName() }), [
    t('csv.numbersHead')
      .split('|')
      .map((h, i) => (i === 0 ? t(unitInfo().th) : h)),
    ...state.extract.numbers.map((n) => [
      n.loc,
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
  const rows: (string | number)[][] = [t('csv.digitsHead').split('|')];
  for (const kind of ['first', 'second', 'firstTwo'] as TestKind[]) {
    for (const r of state.results[kind].rows) {
      rows.push([
        testLabel(kind),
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
  rows.push(t('csv.summaryHead').split('|'));
  for (const kind of ['first', 'second', 'firstTwo'] as TestKind[]) {
    const r = state.results[kind];
    rows.push([
      testLabel(kind),
      r.n,
      r.mad.toFixed(5),
      conformityLabel(r.conformity),
      r.chiSquare.toFixed(3),
      r.pValue.toExponential(3),
      r.ks.toFixed(5),
    ]);
  }
  downloadCsv(t('csv.digitsFile', { t: baseName() }), rows);
});

$('share-title').addEventListener('input', (e) => {
  state.shareTitle = (e.target as HTMLInputElement).value;
  if (state.results) renderShare();
});

$('shared-exit').addEventListener('click', exitShared);

$('challenge-input').addEventListener('input', updateChallengeCount);
$('challenge-go').addEventListener('click', runChallenge);

// ---------------------------------------------------------------------------
// 中英文切换：两个语言版本是独立页面（利于搜索引擎收录），切换时保留 # 片段
// （分享链接、#challenge 等），并记住用户的选择

const LANG_KEY = 'benford-lang';

document.querySelectorAll<HTMLAnchorElement>('.lang-switch a[data-lang]').forEach((a) => {
  a.addEventListener('click', (e) => {
    const target = a.dataset.lang as Lang;
    try {
      localStorage.setItem(LANG_KEY, target);
    } catch {
      /* 隐私模式下可能无法写入，忽略 */
    }
    if (target === getLang()) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    location.href = new URL(a.getAttribute('href')!, location.href).pathname + location.hash;
  });
});

// ---------------------------------------------------------------------------
// 首次打开时的介绍与使用须知（之后可通过页头“使用须知”或页脚链接再次打开）

const INTRO_KEY = 'benford-intro-seen';
const intro = $<HTMLDialogElement>('intro-dialog');

function openIntro(): void {
  if (intro.open) return;
  intro.showModal();
  // 从顶部开始显示，并把焦点放在主按钮上（不让浏览器为了显示焦点而滚动到底部）
  intro.scrollTop = 0;
  $('intro-ok').focus({ preventScroll: true });
}

// 关闭方式：按钮、×、Esc、点击背景；任一方式关闭都记为已读
intro.addEventListener('close', () => {
  try {
    localStorage.setItem(INTRO_KEY, '1');
  } catch {
    /* 无法写入时下次仍会显示，忽略 */
  }
});
intro.addEventListener('click', (e) => {
  if (e.target === intro) intro.close();
});
$('intro-ok').addEventListener('click', () => intro.close());
$('intro-close').addEventListener('click', () => intro.close());
// “了解更多原理”是普通链接（#guide），由页内链接处理切换到对应标签
$('intro-more').addEventListener('click', () => intro.close());
document.querySelectorAll<HTMLElement>('[data-open-intro]').forEach((b) => b.addEventListener('click', openIntro));

{
  let seen = false;
  try {
    seen = localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    /* 隐私模式等无法读取时当作未读 */
  }
  // 搜索引擎爬虫与 Lighthouse 不弹出：内容本身已在页面中，弹窗只是给首次访问的用户看的
  const automated = /bot|crawl|spider|slurp|lighthouse/i.test(navigator.userAgent);
  if (!seen && !automated) openIntro();
}

window.addEventListener('hashchange', () => {
  if (!loadSharedFromHash()) routeHash();
});
if (!loadSharedFromHash()) routeHash();

document.querySelectorAll<HTMLButtonElement>('[data-result-tab]').forEach((b) =>
  b.addEventListener('click', () => showResultTab(b.dataset.resultTab!)),
);
bindTabs('data-bench-class', (key) => {
  benchClass = key as typeof benchClass;
  renderBenchmarkChart();
});

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (state.results) renderTest();
    renderBenchmarkChart();
    if (!$('challenge-result').hidden && countChallengeNumbers() >= CHALLENGE_MIN) runChallenge();
  }, 150);
});
