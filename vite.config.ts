import { defineConfig } from 'vite';
import { seoPlugin, normalizeSiteUrl } from './seo/plugin.ts';

// 正式网址，用于 canonical、Open Graph、sitemap 等。本工具单独部署，由物奇 wuki.xyz/benford/ 转发访问，
// 所以无论实际部署在哪里，正式网址都是 wuki.xyz/benford/。需要时用环境变量覆盖：SITE_URL=https://example.com/ npm run build
const SITE_URL = normalizeSiteUrl(process.env.SITE_URL ?? 'https://wuki.xyz/benford/');
const BUILD_DATE = process.env.BUILD_DATE ?? new Date().toISOString().slice(0, 10);

export default defineConfig({
  // 相对路径，方便部署到 GitHub Pages 或任意静态目录
  base: './',
  build: {
    target: 'es2022',
    // 中文页与英文页是两个独立的静态页面，便于搜索引擎分别收录
    rollupOptions: { input: { zh: 'index.html', en: 'en/index.html' } },
  },
  plugins: [seoPlugin({ siteUrl: SITE_URL, buildDate: BUILD_DATE })],
});
