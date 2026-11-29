import { defineConfig } from 'vite';
import { seoPlugin, normalizeSiteUrl } from './seo/plugin.ts';

// 部署后的正式网址，用于 canonical、Open Graph、sitemap 等。
// 部署到其他域名时用环境变量覆盖：SITE_URL=https://example.com/ npm run build
const SITE_URL = normalizeSiteUrl(process.env.SITE_URL ?? 'https://miragefern.github.io/ben/');
const BUILD_DATE = process.env.BUILD_DATE ?? new Date().toISOString().slice(0, 10);

export default defineConfig({
  // 相对路径，方便部署到 GitHub Pages 或任意静态目录
  base: './',
  build: { target: 'es2022' },
  plugins: [seoPlugin({ siteUrl: SITE_URL, buildDate: BUILD_DATE })],
});
