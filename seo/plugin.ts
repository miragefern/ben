/**
 * 构建期 SEO / GEO 插件：
 * - 替换 index.html 中的 %SITE_URL% 与 %BUILD_DATE%
 * - 从页面上可见的“常见问题”和“使用步骤”自动生成 FAQPage / HowTo 结构化数据，
 *   保证结构化数据与页面内容一致（搜索引擎要求二者匹配）
 * - 生成 robots.txt、sitemap.xml、llms.txt
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { BENCHMARK } from '../src/benchmark.ts';
import type { Benchmark, BenchmarkClass } from '../src/benford.ts';

export interface SeoOptions {
  siteUrl: string;
  buildDate: string;
}

export interface QA {
  question: string;
  answer: string;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

export function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSiteUrl(url: string): string {
  return url.replace(/\/*$/, '/');
}

export function extractFaq(html: string): QA[] {
  const re = /<details class="faq-item"[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<div class="faq-a">([\s\S]*?)<\/div>\s*<\/details>/g;
  return [...html.matchAll(re)].map((m) => ({ question: stripTags(m[1]), answer: stripTags(m[2]) }));
}

export function extractHowToSteps(html: string): string[] {
  const list = html.match(/<ol class="steps" id="howto-steps">([\s\S]*?)<\/ol>/);
  if (!list) return [];
  return [...list[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => stripTags(m[1]));
}

export type PageLang = 'zh' | 'en';

/** 每个语言版本页面的路径（相对站点根目录） */
export const PAGES: Record<PageLang, { path: string; file: string; inLanguage: string }> = {
  zh: { path: '', file: 'index.html', inLanguage: 'zh-CN' },
  en: { path: 'en/', file: 'en/index.html', inLanguage: 'en' },
};

export function pageLang(html: string): PageLang {
  return /<html[^>]*\blang="en/i.test(html) ? 'en' : 'zh';
}

const HOWTO_TEXT: Record<PageLang, { name: string; tool: string }> = {
  zh: { name: '如何用本福特定律检测 PDF 财报中的数字', tool: '本福特定律检查器（浏览器即可，无需安装）' },
  en: { name: "How to check a PDF financial report with Benford's Law", tool: "Benford's Law Checker (runs in the browser, no install)" },
};

export function buildJsonLd(html: string, siteUrl: string): object {
  const lang = pageLang(html);
  const pageUrl = `${siteUrl}${PAGES[lang].path}`;
  const faq = extractFaq(html);
  const steps = extractHowToSteps(html);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        inLanguage: PAGES[lang].inLanguage,
        mainEntity: faq.map((q) => ({
          '@type': 'Question',
          name: q.question,
          acceptedAnswer: { '@type': 'Answer', text: q.answer },
        })),
      },
      {
        '@type': 'HowTo',
        '@id': `${pageUrl}#how-to`,
        name: HOWTO_TEXT[lang].name,
        inLanguage: PAGES[lang].inLanguage,
        tool: { '@type': 'HowToTool', name: HOWTO_TEXT[lang].tool },
        step: steps.map((text, i) => {
          // 步骤以“标题：说明”或 “Title: text” 开头
          const m = text.match(/^(.+?)(?:：|: )(.+)$/);
          return {
            '@type': 'HowToStep',
            position: i + 1,
            name: m ? m[1] : text,
            text: m ? m[2] : text,
            url: `${pageUrl}#how-to`,
          };
        }),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// “财报实测”页：用 src/benchmark.ts 中的数据填充页面，保证页面文字与基准数据一致

const CLASSES = ['quarterly', 'annual', 'foreignAnnual'] as const;
type ClassKey = (typeof CLASSES)[number];

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`;

function classValue(cls: BenchmarkClass, field: string): string {
  const sm = cls.summary;
  if (field === 'count') return String(cls.count);
  if (!sm) throw new Error(`benchmark summary missing for ${cls.label.en}`);
  switch (field) {
    case 'medianN':
      return sm.medianN.toLocaleString('en-US');
    case 'medianMad':
      return sm.medianMad.toFixed(4);
    case 'nigriniNonconform':
      return pct1(sm.nigriniNonconform);
    case 'significant':
      return pct1(sm.significant);
    case 'pooled1':
      return pct1(sm.pooledFirst[0] / sm.pooledFirst.reduce((a, b) => a + b, 0));
    default:
      throw new Error(`unknown benchmark field ${field}`);
  }
}

function benchmarkTable(bench: Benchmark, lang: PageLang): string {
  const h =
    lang === 'en'
      ? ['Report class', 'Reports', 'Numbers per report (median)', 'First-digit MAD (median)', '“Nonconforming” by Nigrini', 'Chi-square significant', "This tool's verdict: conforms / worth a look / clear deviation"]
      : ['报告类别', '报告数', '每份有效数字（中位数）', '首位数字 MAD（中位数）', 'Nigrini 阈值下“不符合”', '卡方检验显著（p &lt; 0.01）', '本工具结论：符合 / 需要关注 / 明显偏离'];
  const rows = CLASSES.map((k) => {
    const c = bench[k];
    const v = c.summary!.verdicts;
    return `<tr><th scope="row">${lang === 'en' ? c.label.en : c.label.zh}</th><td>${c.count}</td><td>${classValue(c, 'medianN')}</td><td>${classValue(c, 'medianMad')}</td><td>${classValue(c, 'nigriniNonconform')}</td><td>${classValue(c, 'significant')}</td><td>${v.low} / ${v.medium} / ${v.high}</td></tr>`;
  });
  return `<div class="table-wrap"><table class="data-table ref-table bench-table" id="bench-table">
              <thead><tr>${h.map((x) => `<th scope="col">${x}</th>`).join('')}</tr></thead>
              <tbody>${rows.join('')}</tbody>
            </table></div>`;
}

/** 替换 %B:total%、%B:ratio%、%B:<类别>.<字段>% 与 <!--BENCHMARK_TABLE--> */
export function fillBenchmark(html: string, lang: PageLang, bench: Benchmark = BENCHMARK): string {
  const total = CLASSES.reduce((a, k) => a + bench[k].count, 0);
  const ratio = median(bench.quarterly.first) / median(bench.annual.first);
  return html
    .replaceAll('%B:total%', String(total))
    .replaceAll('%B:ratio%', ratio.toFixed(1))
    .replace(/%B:(\w+)\.(\w+)%/g, (_, cls: string, field: string) => {
      if (!(CLASSES as readonly string[]).includes(cls)) throw new Error(`unknown benchmark class ${cls}`);
      return classValue(bench[cls as ClassKey], field);
    })
    .replace('<!--BENCHMARK_TABLE-->', benchmarkTable(bench, lang));
}

export function applyPlaceholders(text: string, opts: SeoOptions): string {
  return text.replaceAll('%SITE_URL%', opts.siteUrl).replaceAll('%BUILD_DATE%', opts.buildDate);
}

export function robotsTxt(siteUrl: string): string {
  // 明确允许主流搜索引擎与 AI 搜索/问答爬虫抓取
  const bots = [
    'Baiduspider', 'Sogou web spider', '360Spider', 'YisouSpider', 'Bytespider', 'Googlebot', 'Bingbot',
    'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
    'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot',
  ];
  return [
    'User-agent: *',
    'Allow: /',
    '',
    ...bots.flatMap((b) => [`User-agent: ${b}`, 'Allow: /', '']),
    `Sitemap: ${siteUrl}sitemap.xml`,
    '',
  ].join('\n');
}

export function sitemapXml(siteUrl: string, buildDate: string): string {
  // 每个语言版本互相声明 hreflang，便于搜索引擎按用户语言展示
  const alternates = (Object.keys(PAGES) as PageLang[])
    .map((l) => `    <xhtml:link rel="alternate" hreflang="${PAGES[l].inLanguage}" href="${siteUrl}${PAGES[l].path}" />`)
    .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${siteUrl}" />`)
    .join('\n');
  const urls = (Object.keys(PAGES) as PageLang[])
    .map(
      (l) => `  <url>
    <loc>${siteUrl}${PAGES[l].path}</loc>
    <lastmod>${buildDate}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>${l === 'zh' ? '1.0' : '0.9'}</priority>
${alternates}
  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}

function faqMarkdown(html: string): string {
  return extractFaq(html)
    .map((q) => `### ${q.question}\n\n${q.answer}`)
    .join('\n\n');
}

export function llmsTxt(template: string, pages: Record<PageLang, string>, opts: SeoOptions): string {
  return `${applyPlaceholders(template, opts).trimEnd()}

## 常见问题

${faqMarkdown(pages.zh)}

## FAQ (English)

${faqMarkdown(pages.en)}
`;
}

export function seoPlugin(opts: SeoOptions): Plugin {
  const root = process.cwd();
  const finalHtml: Partial<Record<PageLang, string>> = {};
  const readTemplate = () => readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
  const sourceHtml = (lang: PageLang) => readFileSync(join(root, PAGES[lang].file), 'utf8');

  const files = (pages: Record<PageLang, string>): Record<string, string> => ({
    'robots.txt': robotsTxt(opts.siteUrl),
    'sitemap.xml': sitemapXml(opts.siteUrl, opts.buildDate),
    'llms.txt': llmsTxt(readTemplate(), pages, opts),
  });
  const currentPages = (): Record<PageLang, string> => ({
    zh: finalHtml.zh ?? sourceHtml('zh'),
    en: finalHtml.en ?? sourceHtml('en'),
  });

  return {
    name: 'benford-seo',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const jsonLd = JSON.stringify(buildJsonLd(html, opts.siteUrl), null, 2);
        const out = fillBenchmark(applyPlaceholders(html, opts), pageLang(html)).replace(
          '</head>',
          `  <script type="application/ld+json">\n${jsonLd}\n    </script>\n  </head>`,
        );
        finalHtml[pageLang(html)] = out;
        return out;
      },
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(files(currentPages()))) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
    configureServer(server) {
      // 开发模式下也能访问这些文件
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split('?')[0].replace(/^.*\//, '') ?? '';
        if (!['robots.txt', 'sitemap.xml', 'llms.txt'].includes(name)) return next();
        const all = files({ zh: sourceHtml('zh'), en: sourceHtml('en') });
        const type = name.endsWith('.xml') ? 'application/xml' : 'text/plain';
        res.setHeader('Content-Type', `${type}; charset=utf-8`);
        res.end(all[name]);
      });
    },
  };
}
