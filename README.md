# Yun's Blog

🌐 **在线访问**：[https://yunmengze9.github.io/](https://yunmengze9.github.io/)

这个博客是和 AI 一起折腾出来的，最初只是为了花掉 AI 额度临时起意想做个小站，用来记点东西：

## 现在的实现方式

- **本地离线写作**：直接打开根目录的 `index.html` 就能写文章、存草稿。正文和插图默认存在浏览器的 IndexedDB 里，也可以在「关于」里绑定一个本地文件夹，直接把文章和图片写到硬盘上，不怕清浏览器缓存。
- **静态发布上线**：写完后导出只读阅读版（或直接读取本地绑定目录），运行一键发布脚本把插图和主视觉拆成独立文件写进 `site/`，推送后由 GitHub Actions 自动部署到 GitHub Pages。
- **阅读与小功能**：支持轻量 Markdown、插图自动压缩、栏目筛选、归档、全文搜索、卡片/列表切换、文章目录和阅读进度条，还顺手加了个内置音乐播放器。

## 本地开发

需要 Node.js 22 或更新的 LTS 版本。

```bash
npm ci
```

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 把 `src/` 源码和素材打包成本地离线写作版 `index.html` |
| `npm run build:reader` | 同步更新写作版和阅读版（自动保留 `site/` 里已发布的文章，并输出 `site/hero.webp`） |
| `npm run dev` | 启动本地写作服务（浏览器在 `file://` 下限制本地目录直写时用这个打开） |
| `npm run verify` | 校验 `site/` 发布目录、主视觉、图片引用和只读页完整性 |
| `npm test` | 构建写作版、校验阅读版，并跑一遍单元测试和 Playwright 浏览器测试 |
| `npm run deploy` | 从最新导出页或本地 `blog-data/` 生成 `site/`、拆分插图并提交推送 |
