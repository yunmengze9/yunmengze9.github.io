/**
 * 单文件打包脚本（scripts/build.cjs）
 * - 默认模式（`npm run build`）：使用 esbuild 打包 CSS 与 JS，将头像、图标、背景和主视觉 SVG 内联为根目录离线写作版 `index.html`。
 * - 同步模式（`npm run build:reader`）：在更新根目录写作版的同时，提取 `site/index.html` 现有的公开文章数据，移除写作入口并同步更新线上只读版的外观与脚本。
 */
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const { readPublished } = require('./verify-reader.cjs')

const root = path.resolve(__dirname, '..')
const source = (file) => fs.readFileSync(path.join(root, 'src', file), 'utf8')
/** 调用 esbuild 内存打包指定入口（将引用的 .jpg 背景图直接转为 Base64 Data URL） */
function bundle(entry) {
  const result = esbuild.buildSync({
    absWorkingDir: root,
    entryPoints: ['src/' + entry],
    bundle: true,
    write: false,
    loader: { '.jpg': 'dataurl' },
    charset: 'utf8',
    target: 'es2022',
  })
  return result.outputFiles[0].text
}

// 将首页主视觉直接内联为单层 WebP Base64 Data URL，避免 SVG 嵌套导致的双重 Base64 膨胀
const heroFile = 'hero.webp'
const heroBytes = fs.readFileSync(path.join(root, 'src/assets/voyager-v2.webp'))
const artwork = () => 'data:image/webp;base64,' + heroBytes.toString('base64')

const template = source('template.html')
for (const marker of [
  '/* styles */',
  '/* application */',
  '{{hero}}',
  '{{favicon}}',
  '{{avatar}}',
]) {
  if (template.split(marker).length !== 2) throw Error('模板应包含唯一的构建入口 ' + marker)
}
const avatar =
  'data:image/png;base64,' +
  fs.readFileSync(path.join(root, 'src/assets/avatar.png')).toString('base64')
const rounded = source('assets/avatar.svg').replace('{{portrait}}', avatar)
const icon = 'data:image/svg+xml;base64,' + Buffer.from(rounded).toString('base64')
const editor = template
  .replace('{{favicon}}', icon)
  .replace('{{avatar}}', icon)
  .replace('/* styles */', () => bundle('styles/main.css'))
  .replace('/* application */', () => bundle('js/main.js'))
  .replace('{{hero}}', artwork)
fs.writeFileSync(path.join(root, 'index.html'), editor)

// 仅复用 site/index.html 中已发布的公开文章快照，绝不读取本地浏览器存储中的私人草稿
if (process.argv.includes('--reader')) {
  const siteDir = path.join(root, 'site')
  const file = path.join(siteDir, 'index.html')
  const published = readPublished(fs.readFileSync(file, 'utf8'))
  const reader = editor
    .replace(/\s*<button\s+id="write"[\s\S]*?<\/button>/, '')
    .replace(/(<img\b[^>]*\bclass="art"[^>]*\bsrc=")[^"]+(")/, '$1' + heroFile + '$2')
    .replace(
      /(<script type="application\/json" id="published">)\s*null\s*<\/script>/,
      (_, tag) => tag + JSON.stringify(published).replaceAll('<', '\\u003c') + '</script>',
    )
  require('node:assert/strict').deepEqual(readPublished(reader), published)
  fs.writeFileSync(path.join(siteDir, heroFile), heroBytes)
  fs.writeFileSync(file, reader)
  console.log('阅读版已更新，保留已发布文章', published.posts.length)
}
