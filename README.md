# 本福特定律检查器（Benford PDF Checker）

一个纯前端的 Web 应用：上传 PDF（如公司年报、财务报表），自动提取其中的数字，
与本福特定律（Benford's Law）的理论分布进行对比，找出可疑的偏离。

**所有处理都在浏览器本地完成，PDF 不会上传到任何服务器。**

支持**中文 / English** 双语：页面右上角的开关可在两种语言间切换。

## 功能

- **PDF 解析**：基于 PDF.js，支持中文 PDF（内置 CMap），按坐标拼接文本，避免逐字存储的 PDF 把数字拆散。
- **Word / Excel / CSV**：
  - Excel（.xlsx / .xlsm / .xls）与 ODS 由 SheetJS 解析，读取单元格的**显示值**（千分位、百分号原样保留），
    日期格式单元格（Excel 中存为序列号）与百分比单元格会被识别并排除，自动跳过 1、2、3… 这样的**序号列**，
    结果精确到单元格（如 `资产负债表!C2`），上下文显示整行。不少系统导出的 HTML 格式 `.xls` 也能读取。
  - CSV / TSV：逐字段识别（`"1,234,567"` 是一个金额），自动识别逗号、分号、制表符分隔与 UTF-8 / GBK 编码。
  - Word：`.docx` 读取正文段落和表格行（跳过修订中已删除的文字、域代码、文本框兼容副本）；
    `.doc`（Word 97–2003）通过 OLE 容器与片段表解析，并还原表格行。位置显示为“第 N 段”或“表 1 第 5 行”。
  - 加密文件、Word 95 及更早版本的 `.doc` 会给出明确提示。
- **TXT / Markdown**：自动识别 UTF-8、UTF-16、GBK/GB18030 编码；Markdown 的链接/图片地址、front matter、HTML 标签、
  有序列表序号会被忽略；文本文件按**行号**定位（页码范围筛选也变为行号范围）。网址和邮箱中的数字对所有文件类型都会排除。
- **智能提取数字**：识别千分位（`1,234,567.89`）、括号负数、全角数字，并自动排除干扰项：
  年份、日期/时间、百分比、页码/序号（“第 12 页”）、附注编号、型号/代码（`5G`、`ISO9001`、`000001`）等。
  每一类被排除的数量都会列出。
- **三种检验，与本福特标准分布对比**
  - 首位数字（1–9）
  - 第二位数字（0–9）
  - 前两位数字（10–99），可定位被“偏爱”的具体数字组合
- **统计指标**：MAD（Nigrini 符合度分级）、卡方检验及 p 值、K-S 检验、逐位 Z 检验（1% / 5% 显著性）。
- **小样本修正**：给出“随机波动参考 MAD”，MAD 超阈值但卡方不显著时提示可能只是抽样误差，避免误报。
- **综合结论**：低 / 中 / 高风险，并列出重点核查的数字组合。
- **定位可疑数字**：点击图表中的柱子，列出以该数字开头的所有数字及其页码和上下文。
- **重复值分析**、**筛选条件**（最小数值、页码范围、仅金额格式、去重等）、**CSV 导出**、深色模式。
- 也可以直接粘贴文本，或使用内置的“自然数据 / 编造数据”示例体验。
- **中英文切换**：中文页 `/` 与英文页 `/en/` 是两个独立的静态页面（互相声明 `hreflang`，便于搜索引擎分别收录），
  切换时保留 `#` 中的分享数据，并记住用户的语言选择。英文财报中的日期（December 31, 2024）、Note / Page 编号、
  percent 等也会被自动排除。
- **分享**：一键生成带二维码的分享图（1080×1350 竖图，适合朋友圈、小红书、微博）；分享链接只携带数字分布统计
  （放在 `#` 片段中，不发送给服务器），对方打开即可看到同样的结论和图表，并可一键检测自己的 PDF；
  支持手机系统分享、微信二维码、微博、X、LinkedIn、Telegram、邮件，所有分享内容都附带“不代表存在造假”的声明。
- **小挑战“你能骗过本福特定律吗？”**：手边没有 PDF 的访客可以凭感觉编 30 个以上数字，看是否被识破
  （首位数字分布的似然比：本福特 vs 均匀），结果可以生成分享图挑战朋友。

## 开发

依赖说明：Excel 解析库 SheetJS 按其官方建议从 `cdn.sheetjs.com` 安装（npm 上的旧版本存在已知漏洞），
`npm install` 需要能访问该地址。PDF.js、SheetJS、cfb、fflate 都按需加载，只在上传对应类型的文件时下载。

```bash
npm install
npm run dev      # 本地开发 http://localhost:5173
npm test         # 运行单元测试
npm run build    # 构建静态站点到 dist/
```

构建产物是纯静态文件（`base: './'`），可直接部署到 GitHub Pages、Netlify、Vercel 或任意静态服务器。

## 部署与 SEO / GEO

推送到 `main` 分支后，`.github/workflows/deploy.yml` 会自动测试、构建并发布到 GitHub Pages
（首次使用需在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**）。

本工具是[物奇](https://wuki.xyz/)的 No.001 展品：单独部署，由 `wuki.xyz/benford/` 转发访问
（英文页 `wuki.xyz/benford/en/`）。正式网址通过环境变量 `SITE_URL` 设置，默认就是 `https://wuki.xyz/benford/`，
用于 canonical、Open Graph、sitemap、结构化数据等。所以即使实际部署在 `用户名.github.io/ben/` 之类的地址，
搜索引擎也会把 `wuki.xyz/benford/` 当作正式页面。需要换地址时，在仓库 **Settings → Variables** 中添加 `SITE_URL`，
或本地构建时 `SITE_URL=https://your-domain.com/ npm run build`。

转发时注意：`/benford`（不带斜杠）要 301 跳转到 `/benford/`（页面用的是相对路径）；
不要在原部署地址加 `noindex` 响应头，否则会随转发带到正式页面。

构建时 `seo/plugin.ts` 会：

- 替换 `index.html` 中的 `%SITE_URL%`、`%BUILD_DATE%`；
- 从页面上可见的“常见问题”和“使用步骤”自动生成 FAQPage、HowTo 结构化数据（与页面内容保持一致）；
- 生成 `robots.txt`（明确允许搜索引擎和 AI 爬虫）、带 `hreflang` 的双语 `sitemap.xml`，以及 `llms.txt`
  （面向大模型的站点摘要，模板在 `seo/llms.txt`，自动附上中英文常见问题）。

新增或修改界面文案时，在 `src/i18n.ts` 中同时填写中英文（测试会检查两种语言的键和占位符一致）；
修改页面结构时，`index.html` 与 `en/index.html` 需同步修改。

`tests/seo.test.ts` 会校验页面中的参考数据表与算法一致、结构化数据与可见内容一致。

上线后建议：

- 在 [Google Search Console](https://search.google.com/search-console)、[百度搜索资源平台](https://ziyuan.baidu.com/)、
  [Bing Webmaster Tools](https://www.bing.com/webmasters) 验证网站并提交 `sitemap.xml`；
- 注意：`robots.txt` 只在域名根目录生效，`wuki.xyz/benford/robots.txt` 不会被读取。
  物奇根目录的 `robots.txt` 已经声明了 `https://wuki.xyz/benford/sitemap.xml`，也可以在上述平台直接提交它。

## 代码结构

| 文件 | 作用 |
|---|---|
| `src/benford.ts` | 统计核心：期望分布、各项检验、MAD 分级、综合结论 |
| `src/extract.ts` | 从文本提取数字及过滤规则 |
| `src/pdf.ts` | PDF.js 文本提取 |
| `src/textfile.ts` | TXT / Markdown 读取（编码识别、Markdown 清理、按行拆分） |
| `src/office.ts` | Word / Excel / ODS / CSV 读取（按单元格、段落、表格行定位） |
| `tests/fixtures/` | 由 LibreOffice 生成的真实 Office 测试文件，`make_fixtures.py` 可重新生成 |
| `src/chart.ts` | 实际分布 vs 期望分布对比图（SVG） |
| `src/demo.ts` | 示例数据生成 |
| `src/share.ts` | 分享链接编码 / 解码、分享文案、社交平台链接 |
| `src/card.ts` | 分享图（Canvas）与二维码 |
| `src/shareui.ts` | 分享面板 |
| `src/challenge.ts` | “骗过本福特定律”小挑战 |
| `src/main.ts` | 界面逻辑与语言切换 |
| `src/i18n.ts` | 中英文界面文案字典 |
| `index.html` / `en/index.html` | 中文页 / 英文页（两者的元素 id 必须一致，测试会检查） |
| `seo/` | 构建期 SEO 插件与 llms.txt 模板 |
| `public/` | 图标、分享图、manifest |
| `tests/` | Vitest 单元测试 |

## 使用建议

- 样本量至少 100 个，最好超过 500 个；前两位数字检验最好超过 1000 个。
- 年报中正文、目录等部分的数字意义不大，建议用页码范围只选**财务报表及附注**部分。
- 财务报表金额通常带千分位，开启“仅统计金额格式数字”可进一步排除股票代码、电话等。

## 局限性

偏离本福特定律**不等于**造假，符合也**不代表**没有问题。数值范围受限的数据（单价、工资、编号）、
有上下限或被截断的数据、样本量过小的数据本来就不服从该定律。检验结果只能作为进一步审计核查的线索。
扫描件 PDF 没有文本层，需要先 OCR。
