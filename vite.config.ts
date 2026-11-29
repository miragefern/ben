import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径，方便部署到 GitHub Pages 或任意静态目录
  base: './',
  build: { target: 'es2022' },
});
