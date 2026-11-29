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
const site = 'https://example.com/ben/';

function tableCells(id: string): number[] {
  const table = html.match(new RegExp(`<table[^>]*id="${id}"[\\s\\S]*?</table>`))![0];
  return [...table.matchAll(/<td>([\d.]+)%<\/td>/g)].map((m) => Number(m[1]));
}

describe('页面中的静态参考数据与算法一致', () => {
  it('首位数字期望分布表', () => {
    const expected = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => Number((expectedProportion('first', d) * 100).toFixed(1)));
    expect(tableCells('first-digit-table')).toEqual(expected);
  });

  it('第二位数字期望分布表', () => {
    const expected = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) =>
      Number((expectedProportion('second', d) * 100).toFixed(1)),
    );
    expect(tableCells('second-digit-table')).toEqual(expected);
  });

  it('llms.txt 中的数据与页面一致', () => {
    const tpl = readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
    for (const d of [1, 5, 9]) {
      expect(tpl).toContain(`${d} = ${(expectedProportion('first', d) * 100).toFixed(1)}%`);
    }
  });
});

describe('结构化数据', () => {
  it('FAQPage 与页面上的常见问题一一对应', () => {
    const visible = (html.match(/class="faq-item"/g) ?? []).length;
    const faq = extractFaq(html);
    expect(visible).toBeGreaterThanOrEqual(5);
    expect(faq).toHaveLength(visible);
    for (const q of faq) {
      expect(q.question).toMatch(/？$/);
      expect(q.answer.length).toBeGreaterThan(30);
      expect(q.answer).not.toMatch(/[<>]/);
    }
  });

  it('HowTo 步骤来自页面', () => {
    const steps = extractHowToSteps(html);
    expect(steps).toHaveLength(5);
    const ld = buildJsonLd(html, site) as { '@graph': Array<Record<string, unknown>> };
    const howto = ld['@graph'].find((n) => n['@type'] === 'HowTo') as { step: Array<{ name: string; text: string }> };
    expect(howto.step[0].name).toBe('上传 PDF');
    expect(howto.step[0].text).not.toContain('上传 PDF：');
  });

  it('页面内的 JSON-LD 是合法 JSON', () => {
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) expect(() => JSON.parse(b[1])).not.toThrow();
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

  it('sitemap.xml', () => {
    const s = sitemapXml(site, '2026-11-29');
    expect(s).toContain(`<loc>${site}</loc>`);
    expect(s).toContain('<lastmod>2026-11-29</lastmod>');
  });

  it('llms.txt 替换占位符并附带常见问题', () => {
    const tpl = readFileSync(join(root, 'seo', 'llms.txt'), 'utf8');
    const out = llmsTxt(tpl, html, { siteUrl: site, buildDate: '2026-11-29' });
    expect(out).not.toContain('%SITE_URL%');
    expect(out).toMatch(/^# /);
    expect(out).toContain('## 常见问题');
    expect(out).toContain('### 本福特定律能证明财报造假吗？');
  });

  it('去除标签与实体', () => {
    expect(stripTags('<b>A</b> &amp;  B')).toBe('A & B');
  });
});

describe('页面基础 SEO', () => {
  it('只有一个 h1，且包含核心关键词', () => {
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) ?? [];
    expect(h1).toHaveLength(1);
    expect(h1[0]).toContain('本福特定律');
  });

  it('title 与 description 长度合适', () => {
    const title = html.match(/<title>([^<]+)<\/title>/)![1];
    const desc = html.match(/<meta\s+name="description"\s+content="([^"]+)"/)![1];
    expect(title).toContain('本福特定律');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(desc.length).toBeGreaterThan(60);
    expect(desc.length).toBeLessThanOrEqual(160);
  });
});
