const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const { readPublished } = require('./verify-reader.cjs')

const root = path.resolve(__dirname, '..')
const source = (file) => fs.readFileSync(path.join(root, 'src', file), 'utf8')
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

// SVG images loaded through an <img> cannot load external subresources.
function artwork() {
  const svg = source('assets/vegas-layout.svg').replace(
    /href="([\w-]+\.(jpg|webp|png))"/g,
    (_, file, ext) => {
      const bytes = fs.readFileSync(path.join(root, 'src/assets', file))
      return (
        'href="data:image/' +
        (ext === 'jpg' ? 'jpeg' : ext) +
        ';base64,' +
        bytes.toString('base64') +
        '"'
      )
    },
  )
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
}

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

// Only reuse the existing public snapshot. Never read drafts from a browser profile.
if (process.argv.includes('--reader')) {
  const file = path.join(root, 'site/index.html')
  const published = readPublished(fs.readFileSync(file, 'utf8'))
  const reader = editor
    .replace(/\s*<button\s+id="write"[\s\S]*?<\/button>/, '')
    .replace(
      /(<script type="application\/json" id="published">)\s*null\s*<\/script>/,
      (_, tag) => tag + JSON.stringify(published).replaceAll('<', '\\u003c') + '</script>',
    )
  require('node:assert/strict').deepEqual(readPublished(reader), published)
  fs.writeFileSync(file, reader)
  console.log('阅读版已更新，保留已发布文章', published.posts.length)
}
