// 把 PDF.js 的 CMap（中文等 CID 字体需要）和标准字体复制到 public/，供浏览器加载
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('pdfjs-dist/package.json'));
const outDir = join(import.meta.dirname, '..', 'public', 'pdfjs');
mkdirSync(outDir, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts']) {
  cpSync(join(pkgDir, dir), join(outDir, dir), { recursive: true });
}
console.log('PDF.js assets copied to public/pdfjs');
