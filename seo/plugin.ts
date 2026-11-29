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

export function buildJsonLd(html: string, siteUrl: string): object {
  const faq = extractFaq(html);
  const steps = extractHowToSteps(html);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FAQPage',
        '@id': `${siteUrl}#faq`,
        inLanguage: 'zh-CN',
        mainEntity: faq.map((q) => ({
          '@type': 'Question',
          name: q.question,
          acceptedAnswer: { '@type': 'Answer', text: q.answer },
        })),
      },
      {
        '@type': 'HowTo',
        '@id': `${siteUrl}#how-to`,
        name: '如何用本福特定律检测 PDF 财报中的数字',
        inLanguage: 'zh-CN',
        tool: { '@type': 'HowToTool', name: '本福特定律检查器（浏览器即可，无需安装）' },
        step: steps.map((text, i) => {
          const [name, ...rest] = text.split('：');
          return {
            '@type': 'HowToStep',
            position: i + 1,
            name,
            text: rest.join('：') || text,
            url: `${siteUrl}#how-to`,
          };
        }),
      },
    ],
  };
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
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${siteUrl}</loc>
    <lastmod>${buildDate}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;
}

export function llmsTxt(template: string, html: string, opts: SeoOptions): string {
  const faq = extractFaq(html)
    .map((q) => `### ${q.question}\n\n${q.answer}`)
    .join('\n\n');
  return `${applyPlaceholders(template, opts).trimEnd()}\n\n## 常见问题\n\n${faq}\n`;
}

export function seoPlugin(opts: SeoOptions): Plugin {
  const root = process.cwd();
  let finalHtml = '';
  const readTemplate = () => readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
  const sourceHtml = () => readFileSync(join(root, 'index.html'), 'utf8');

  const files = (html: string): Record<string, string> => ({
    'robots.txt': robotsTxt(opts.siteUrl),
    'sitemap.xml': sitemapXml(opts.siteUrl, opts.buildDate),
    'llms.txt': llmsTxt(readTemplate(), html, opts),
  });

  return {
    name: 'benford-seo',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const jsonLd = JSON.stringify(buildJsonLd(html, opts.siteUrl), null, 2);
        finalHtml = applyPlaceholders(html, opts).replace(
          '</head>',
          `  <script type="application/ld+json">\n${jsonLd}\n    </script>\n  </head>`,
        );
        return finalHtml;
      },
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(files(finalHtml || sourceHtml()))) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
    configureServer(server) {
      // 开发模式下也能访问这些文件
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split('?')[0].replace(/^.*\//, '') ?? '';
        const all = files(sourceHtml());
        if (!(name in all)) return next();
        const type = name.endsWith('.xml') ? 'application/xml' : 'text/plain';
        res.setHeader('Content-Type', `${type}; charset=utf-8`);
        res.end(all[name]);
      });
    },
  };
}
