import { defineConfig } from 'vite';
import { seoPlugin, normalizeSiteUrl } from './seo/plugin.ts';

// 部署后的正式网址，用于 canonical、Open Graph、sitemap 等。
// 部署到其他域名时用环境变量覆盖：SITE_URL=https://example.com/ npm run build
const SITE_URL = normalizeSiteUrl(process.env.SITE_URL ?? 'https://miragefern.github.io/ben/');
const BUILD_DATE = process.env.BUILD_DATE ?? new Date().toISOString().slice(0, 10);

export default defineConfig({
  // 相对路径，方便部署到 GitHub Pages 或任意静态目录
  base: './',
  build: {
    target: 'es2022',
    // 中文页与英文页是两个独立的静态页面，便于搜索引擎分别收录
    rollupOptions: {
      input: { zh: 'index.html', en: 'en/index.html' },
      output: {
        // Some static hosts serve .mjs as application/octet-stream.
        assetFileNames: (asset) => asset.names.includes('pdf.worker.min.mjs')
          ? 'assets/[name]-[hash].js'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [seoPlugin({ siteUrl: SITE_URL, buildDate: BUILD_DATE })],
});
