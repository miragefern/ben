import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  extractFaq,
  extractHowToSteps,
  buildJsonLd,
  robotsTxt,
  sitemapXml,
  llmsTxt,
  normalizeSiteUrl,
  stripTags,
} from '../seo/plugin';
import { expectedProportion } from '../src/benford';

const root = join(import.meta.dirname, '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const htmlEn = readFileSync(join(root, 'en', 'index.html'), 'utf8');
const site = 'https://example.com/ben/';

function tableCells(id: string, source = html): number[] {
  const html = source;
  const table = html.match(new RegExp(`<table[^>]*id="${id}"[\\s\\S]*?</table>`))![0];
  return [...table.matchAll(/<td>([\d.]+)%<\/td>/g)].map((m) => Number(m[1]));
}

describe('页面中的静态参考数据与算法一致', () => {
  it.each([['中文页', html], ['英文页', htmlEn]])('%s：首位、第二位数字期望分布表', (_, page) => {
    const first = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => Number((expectedProportion('first', d) * 100).toFixed(1)));
    const second = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) =>
      Number((expectedProportion('second', d) * 100).toFixed(1)),
    );
    expect(tableCells('first-digit-table', page)).toEqual(first);
    expect(tableCells('second-digit-table', page)).toEqual(second);
  });

  it('llms.txt 中的数据与页面一致', () => {
    const tpl = readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
    for (const d of [1, 5, 9]) {
      expect(tpl).toContain(`${d} = ${(expectedProportion('first', d) * 100).toFixed(1)}%`);
    }
  });
});

describe('结构化数据', () => {
  it.each([['中文页', html, /？$/], ['英文页', htmlEn, /\?$/]] as const)('%s：FAQPage 与可见问答一一对应', (_, page, qEnd) => {
    const visible = (page.match(/class="faq-item"/g) ?? []).length;
    const faq = extractFaq(page);
    expect(visible).toBeGreaterThanOrEqual(5);
    expect(faq).toHaveLength(visible);
    for (const q of faq) {
      expect(q.question).toMatch(qEnd);
      expect(q.answer.length).toBeGreaterThan(30);
      expect(q.answer).not.toMatch(/[<>]/);
    }
  });

  it('两个语言版本的问答数量相同', () => {
    expect(extractFaq(htmlEn)).toHaveLength(extractFaq(html).length);
  });

  it('HowTo 步骤来自页面，并使用对应语言', () => {
    expect(extractHowToSteps(html)).toHaveLength(5);
    const zh = buildJsonLd(html, site) as { '@graph': Array<Record<string, unknown>> };
    const zhHowto = zh['@graph'].find((n) => n['@type'] === 'HowTo') as { step: Array<{ name: string; text: string; url: string }> };
    expect(zhHowto.step[0].name).toBe('上传文件');
    expect(zhHowto.step[0].text).not.toContain('上传文件：');
    expect(zhHowto.step[0].url).toBe(`${site}#how-to`);

    const en = buildJsonLd(htmlEn, site) as { '@graph': Array<Record<string, unknown>> };
    const enHowto = en['@graph'].find((n) => n['@type'] === 'HowTo') as {
      inLanguage: string;
      step: Array<{ name: string; url: string }>;
    };
    expect(enHowto.inLanguage).toBe('en');
    expect(enHowto.step[0].name).toBe('Upload the file');
    expect(enHowto.step[0].url).toBe(`${site}en/#how-to`);
  });

  it.each([['中文页', html], ['英文页', htmlEn]])('%s：页面内的 JSON-LD 是合法 JSON', (_, page) => {
    const blocks = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) expect(() => JSON.parse(b[1])).not.toThrow();
  });
});

describe('中英文页面', () => {
  const ids = (page: string) => new Set([...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

  it('两个页面的元素 id 完全一致（脚本依赖这些 id）', () => {
    expect([...ids(htmlEn)].sort()).toEqual([...ids(html)].sort());
  });

  it('两个页面互相声明 hreflang，canonical 指向自己', () => {
    for (const page of [html, htmlEn]) {
      expect(page).toContain('hreflang="zh-CN" href="%SITE_URL%"');
      expect(page).toContain('hreflang="en" href="%SITE_URL%en/"');
      expect(page).toContain('hreflang="x-default"');
    }
    expect(html).toContain('<link rel="canonical" href="%SITE_URL%" />');
    expect(htmlEn).toContain('<link rel="canonical" href="%SITE_URL%en/" />');
  });

  it('语言切换开关标记了当前语言', () => {
    expect(html).toMatch(/data-lang="zh"[^>]*aria-current="page"/);
    expect(htmlEn).toMatch(/data-lang="en"[^>]*aria-current="page"/);
  });

  it('英文页的相对资源路径指向上一级', () => {
    for (const ref of ['../favicon.svg', '../manifest.webmanifest', '../llms.txt']) expect(htmlEn).toContain(ref);
    expect(htmlEn).not.toMatch(/href="favicon\.svg"/);
  });
});

describe('SEO 文件', () => {
  it('网址规范化', () => {
    expect(normalizeSiteUrl('https://a.com')).toBe('https://a.com/');
    expect(normalizeSiteUrl('https://a.com/x//')).toBe('https://a.com/x/');
  });

  it('robots.txt 允许抓取并指向 sitemap', () => {
    const r = robotsTxt(site);
    expect(r).toContain('User-agent: *\nAllow: /');
    expect(r).toContain('User-agent: GPTBot');
    expect(r).toContain('User-agent: Baiduspider');
    expect(r).toContain(`Sitemap: ${site}sitemap.xml`);
    expect(r).not.toMatch(/Disallow/);
  });

  it('sitemap.xml 包含两个语言版本及 hreflang', () => {
    const s = sitemapXml(site, '2026-11-29');
    expect(s).toContain(`<loc>${site}</loc>`);
    expect(s).toContain(`<loc>${site}en/</loc>`);
    expect(s).toContain('<lastmod>2026-11-29</lastmod>');
    expect(s).toContain(`hreflang="en" href="${site}en/"`);
    expect(s).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
  });

  it('llms.txt 替换占位符并附带中英文常见问题', () => {
    const tpl = readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
    const out = llmsTxt(tpl, { zh: html, en: htmlEn }, { siteUrl: site, buildDate: '2026-11-29' });
    expect(out).not.toContain('%SITE_URL%');
    expect(out).toMatch(/^# /);
    expect(out).toContain('## 常见问题');
    expect(out).toContain('### 检验结果偏离本福特定律，说明数据有问题吗？');
    expect(out).toContain('## FAQ (English)');
    expect(out).toContain("### If the result deviates from Benford's Law, is something wrong with the data?");
    expect(out).toContain(`${site}en/`);
  });

  it('去除标签与实体', () => {
    expect(stripTags('<b>A</b> &amp;  B')).toBe('A & B');
  });
});

describe('页面基础 SEO', () => {
  it.each([['中文页', html, '本福特定律'], ['英文页', htmlEn, "Benford's Law"]])('%s：只有一个 h1，且包含核心关键词', (_, page, kw) => {
    const h1 = page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) ?? [];
    expect(h1).toHaveLength(1);
    expect(h1[0]).toContain(kw);
  });

  it.each([['中文页', html, '本福特定律'], ['英文页', htmlEn, "Benford's Law"]])('%s：title 与 description 长度合适', (_, page, kw) => {
    const title = page.match(/<title>([^<]+)<\/title>/)![1];
    const desc = page.match(/<meta\s+name="description"\s+content="([^"]+)"/)![1];
    expect(title).toContain(kw);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(desc.length).toBeGreaterThan(60);
    expect(desc.length).toBeLessThanOrEqual(160);
  });
});

describe('措辞', () => {
  // 页面与分享内容保持中性、克制：不出现“造假”等定性用语
  const LOADED = /造假|舞弊|欺诈|假账|编造|捏造|伪造|识破|骗过|可疑|作假|fraud|fabricat|suspicious|cook the books|\bfool|manipulat/i;
  const strip = (text: string) =>
    text
      .replace(/id="demo-fabricated"/g, '') // 元素 id
      .replace(/<cite>Benford's Law: Applications for Forensic Accounting, Auditing, and Fraud Detection<\/cite>/g, '') // 文献标题
      .replace(/Benford's Law: Applications for Forensic Accounting, Auditing, and Fraud Detection/g, '');

  it.each([
    ['index.html', html],
    ['en/index.html', htmlEn],
    ['seo/llms.txt', readFileSync(join(root, 'seo', 'llms.txt'), 'utf8')],
    ['public/manifest.webmanifest', readFileSync(join(root, 'public', 'manifest.webmanifest'), 'utf8')],
  ])('%s 不含定性用语', (_, text) => {
    const hits = strip(text).split('\n').filter((l) => LOADED.test(l));
    expect(hits).toEqual([]);
  });

  it('界面文案字典不含定性用语', async () => {
    const { ALL_DICTS } = await import('../src/i18n');
    for (const dict of Object.values(ALL_DICTS)) {
      const hits = Object.entries(dict).filter(([, v]) => LOADED.test(v));
      expect(hits).toEqual([]);
    }
  });
});

describe('标签式页面结构', () => {
  it.each([['中文页', html], ['英文页', htmlEn]])('%s：五个标签面板，导航链接一一对应', (_, page) => {
    const panels = [...page.matchAll(/class="[^"]*\btab-panel\b[^"]*" id="([^"]+)"/g)].map((m) => m[1]);
    const tabs = [...page.matchAll(/class="main-tab" id="tab-([^"]+)" href="#([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(panels).toEqual(['analyze', 'benchmark', 'challenge', 'guide', 'faq']);
    expect(tabs.map(([a, b]) => (a === b ? a : `${a}≠${b}`))).toEqual(panels);
    // 默认显示“检测文件”；没有脚本时全部显示（只在 .js 下隐藏）
    expect(page).toMatch(/class="tab-panel active" id="analyze"/);
    expect(page).toContain("document.documentElement.classList.add('js')");
  });

  it.each([['zh', html], ['en', htmlEn]] as const)('%s：财报实测的数字在构建时由基准数据填入', async (lang, page) => {
    const { fillBenchmark } = await import('../seo/plugin');
    const out = fillBenchmark(page, lang);
    expect(out).not.toMatch(/%B:/);
    expect(out).not.toContain('<!--BENCHMARK_TABLE-->');
    const rows = out.match(/<table[^>]*id="bench-table"[\s\S]*?<\/table>/)![0].match(/<tr><th scope="row">/g) ?? [];
    expect(rows).toHaveLength(3);
    expect(out).toMatch(/fact-value">\d+(\.\d)?%</);
  });
});

describe('首次打开的介绍弹窗', () => {
  it.each([
    ['中文页', html, ['什么是本福特定律', '常见用途', '使用须知', '不代表数据一定有误', '不构成审计意见', '不会上传']],
    ['英文页', htmlEn, ["What is Benford's Law", 'Common uses', 'Please note', 'does not mean the data is wrong', 'not an audit opinion', 'never uploaded']],
  ])('%s：介绍、用途与使用须知', (_, page, phrases) => {
    const dialog = page.match(/<dialog class="intro-dialog" id="intro-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
    expect(dialog).not.toBe('');
    for (const p of phrases) expect(dialog).toContain(p);
    // 九个首位数字的期望比例与算法一致
    const values = [...dialog.matchAll(/<span class="v">([\d.]+)%<\/span>/g)].map((m) => Number(m[1]));
    expect(values).toEqual([30.1, 17.6, 12.5, 9.7, 7.9, 6.7, 5.8, 5.1, 4.6]);
    // 可以随时再次打开
    expect((page.match(/data-open-intro/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
