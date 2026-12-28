/**
 * 纯 Node 单元测试套件（tests/units.mjs）
 * 无需启动浏览器，快速验证轻量 Markdown 渲染边界、缩略图提取与代码隔离、
 * 音乐资源路径安全解析、文章摘要提取以及发布时的插图拆分/去重/孤立清理与目录白名单校验。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { note, summary, stripImages, firstImage } from '../src/js/format.js'
import { tracks, resolveMusicAsset } from '../src/js/playlist.js'

const require = createRequire(import.meta.url)
const { externalize, syncImages, verifyImages } = require('../scripts/site-images.cjs')
const { verifyFiles } = require('../scripts/verify-reader.cjs')
const png = 'data:image/png;base64,iVBORw0KGgo='
const count = (html, pattern) => (html.match(pattern) || []).length

// 1. Markdown 正文与图片安全渲染测试（含缺失图提示、原型链属性防护与危险协议拦截）
assert.match(note('![丢失](img:nope)'), /<p class="note-missing">图片缺失：丢失<\/p>/)
assert.match(note('看 ![丢失](img:nope) 这'), /<span class="note-missing">图片缺失：丢失<\/span>/)
assert.match(note('![](img:constructor)'), /note-missing/, 'prototype keys are not images')
const nul = note('a \u00000\u0000 ![x](img:k) \u00009\u0000', { k: png })
assert.equal(count(nul, /<img /g), 1)
assert.doesNotMatch(nul, /undefined/)
const figure = note('![说明](img:k)', { k: png })
assert.match(figure, /<img src="data:image\/png;base64,iVBORw0KGgo=" alt=""/)
assert.match(figure, /<figcaption>说明<\/figcaption>/)
assert.match(
  note('![x](img:k)', { k: 'images/0123456789abcdef.webp' }),
  /src="images\/0123456789abcdef\.webp"/,
)
assert.match(note('![x](img:k)', { k: 'blob:null/1234-5678' }), /src="blob:null\/1234-5678"/)
for (const bad of ['images/../evil.webp', 'javascript:alert(1)', 'data:image/svg+xml;base64,AA=='])
  assert.match(note('![x](img:k)', { k: bad }), /note-missing/, bad)
assert.doesNotMatch(note('![x](blob:null/evil)'), /<img /, 'raw markdown blob URLs are ignored')
// 代码窗口结构测试：顶部固定栏包含语言标签与复制按钮，<pre> 仅保留转义后的纯代码正文
const codeWithLang = note('```powershell\n$a = 1 < 2\n```')
assert.match(codeWithLang, /<div class="code-block"><div class="code-head">/)
assert.match(codeWithLang, /<span class="code-lang">powershell<\/span>/)
assert.match(codeWithLang, /data-action="copyCode">复制代码<\/button>/)
assert.match(codeWithLang, /<pre>\$a = 1 &lt; 2<\/pre>/)
const codePlain = note('~~~\nline1\nline2\n~~~')
assert.match(codePlain, /<span class="code-lang">code<\/span>/)
assert.match(codePlain, /<pre>line1\nline2<\/pre>/)

// 2. 卡片缩略图提取测试：取首张合法图片，严格跳过围栏代码块与行内代码中的示例语法
const online = 'images/0123456789abcdef.webp'
assert.equal(firstImage('没有配图'), null)
assert.equal(firstImage(''), null)
assert.deepEqual(firstImage('![  块级说明  ](img:k)', { k: png }), { src: png, alt: '块级说明' })
assert.deepEqual(firstImage('前文 ![行内图](img:k) 后文', { k: png }), {
  src: png,
  alt: '行内图',
})
assert.deepEqual(firstImage('![直接](' + png + ')'), { src: png, alt: '直接' })
assert.deepEqual(firstImage('![线上](img:web)', { web: online }), { src: online, alt: '线上' })
assert.deepEqual(firstImage('![一](img:a)\n\n![二](img:b)', { a: png, b: online }), {
  src: png,
  alt: '一',
})
assert.equal(firstImage('![原型](img:constructor)'), null, 'prototype keys are not images')
assert.equal(firstImage('![继承](img:k)', Object.create({ k: png })), null)
assert.equal(firstImage('![继承](img:toString)', Object.create({ toString: png })), null)
assert.deepEqual(
  firstImage(
    '![缺](img:nope) ![坏路径](img:path) ![脚本](img:js) ![矢量](img:svg) ![有效](img:k)',
    {
      path: 'images/../evil.webp',
      js: 'javascript:alert(1)',
      svg: 'data:image/svg+xml;base64,AA==',
      k: online,
    },
  ),
  { src: online, alt: '有效' },
)
assert.deepEqual(
  firstImage('![矢量](data:image/svg+xml;base64,AA==) 后 ![真实](img:k)', { k: png }),
  { src: png, alt: '真实' },
)
const fenced = '```md\n![代码](img:k)\n```\n\n~~~\n![代码](img:k)\n~~~'
assert.equal(firstImage(fenced, { k: png }), null)
assert.equal(firstImage('`![行内](img:k)` 和 ``![双反引号](img:k)``', { k: png }), null)
assert.deepEqual(firstImage('`![行内](img:k)` 和 ![真实](img:k)', { k: png }), {
  src: png,
  alt: '真实',
})
assert.deepEqual(
  firstImage('```js\n![代码](img:k)\n```\n\n~~~md\n![代码](img:k)\n~~~\n\n![代码后](img:k)', {
    k: png,
  }),
  { src: png, alt: '代码后' },
)
assert.deepEqual(firstImage('- `![代码](img:k)`\n- ![列表图](img:k)', { k: png }), {
  src: png,
  alt: '列表图',
})
assert.deepEqual(firstImage('# 标题 `![代码](img:k)` 与 ![头图](img:k)', { k: png }), {
  src: png,
  alt: '头图',
})
// 图注内部允许包含行内反引号代码，与 note() 的渲染行为保持一致
assert.deepEqual(firstImage('![`代码`](img:k)', { k: png }), { src: png, alt: '`代码`' })
assert.deepEqual(firstImage('前文 ![`代码`](img:k) 后文', { k: png }), {
  src: png,
  alt: '`代码`',
})

// 3. 歌单资源路径解析测试：校验写作版（site/music/）与阅读版（music/）前缀及路径穿越拦截
assert.ok(Array.isArray(tracks) && tracks.length > 0)
for (const track of tracks) {
  assert.ok(track.title && track.artist)
  assert.ok(resolveMusicAsset(track.audio, true).startsWith('music/'))
  assert.ok(fs.existsSync(path.join('site/music', track.audio)), 'missing audio ' + track.audio)
  if (track.cover) {
    assert.ok(resolveMusicAsset(track.cover, true, 'cover').startsWith('music/'))
    assert.ok(fs.existsSync(path.join('site/music', track.cover)), 'missing cover ' + track.cover)
  }
}
assert.equal(resolveMusicAsset('song.mp3', true), 'music/song.mp3')
assert.equal(resolveMusicAsset('song.mp3', false), 'site/music/song.mp3')
assert.equal(resolveMusicAsset('cover.webp', true, 'cover'), 'music/cover.webp')
assert.equal(resolveMusicAsset('cover.webp', false, 'cover'), 'site/music/cover.webp')
assert.equal(resolveMusicAsset('clip.flac', false), 'site/music/clip.flac')
assert.equal(
  resolveMusicAsset('data:image/png;base64,AAAA', true, 'cover'),
  'data:image/png;base64,AAAA',
)
assert.equal(resolveMusicAsset('data:image/png;base64,AAAA', true, 'audio'), '')
assert.equal(resolveMusicAsset('blob:null/abc-123', false), 'blob:null/abc-123')
assert.equal(resolveMusicAsset('javascript:alert(1)', true), '')
assert.equal(resolveMusicAsset('../evil.mp3', true), '')
assert.equal(resolveMusicAsset('music/song.mp3', true), '')
assert.equal(resolveMusicAsset('evil.html', true, 'cover'), '')
assert.equal(resolveMusicAsset('song.exe', true), '')
assert.equal(resolveMusicAsset(42, true), '')

// 4. 摘要与全文检索纯文本提取测试
assert.equal(summary('![图](img:a)\n\n## 第一段 ![小图](img:b) 正文'), '第一段 正文')
assert.equal(summary('![只有图](img:a)'), '')
assert.equal(stripImages('看 ![电路图](img:a) 吧', true), '看 电路图 吧')

// 5. 发布插图与主视觉外置测试：Base64 图片拆分为哈希命名文件、相同图片自动复用单文件、主视觉外置为 hero.webp 且支持幂等重复执行
const webp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
const html =
  '<img class="art" src="' +
  webp +
  '"><script type="application/json" id="published">' +
  JSON.stringify({
    name: 'a',
    posts: [
      { id: 1, body: '![](img:k)', images: { k: png, again: png } },
      { id: 2, body: 'no images' },
    ],
  }) +
  '</script><p>y</p>'
const out = externalize(html)
const ref = out.snapshot.posts[0].images.k
assert.match(ref, /^images\/[0-9a-f]{16}\.png$/)
assert.equal(out.snapshot.posts[0].images.again, ref)
assert.equal(out.files.size, 1, 'identical pictures share one file')
assert.equal(out.hero?.file, 'hero.webp')
assert.ok(out.html.startsWith('<img class="art" src="hero.webp">') && out.html.endsWith('<p>y</p>'))
assert.doesNotMatch(out.html, /data:image/)
assert.equal(externalize(out.html).html, out.html, 'externalize is idempotent')

const site = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-units-'))
try {
  fs.mkdirSync(path.join(site, 'images'))
  fs.writeFileSync(path.join(site, 'images/0000000000000000.png'), 'stale')
  syncImages(site, out.files, out.snapshot, out.hero)
  assert.ok(fs.existsSync(path.join(site, 'hero.webp')), 'hero.webp is written')
  assert.deepEqual(fs.readdirSync(path.join(site, 'images')), [path.basename(ref)])
  verifyImages(site, out.snapshot)
  fs.writeFileSync(path.join(site, 'images/0000000000000000.png'), 'stale')
  assert.throws(() => verifyImages(site, out.snapshot), /没有被任何已发布文章引用/)
  fs.rmSync(path.join(site, 'images'), { recursive: true })
  assert.throws(() => verifyImages(site, out.snapshot), /缺少文章插图/)
  syncImages(site, out.files, out.snapshot)
  syncImages(site, new Map(), { posts: [] })
  assert.ok(!fs.existsSync(path.join(site, 'images')), 'empty images folder is removed')
} finally {
  fs.rmSync(site, { recursive: true, force: true })
}

// 6. 发布目录安全安检测试：`site/` 白名单、hero.webp 校验与 `site/music/` 安全格式校验
const publishDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-publish-'))
try {
  const snapshot = { name: 'a', bio: '', about: '', posts: [] }
  const minimalHtml =
    '<script type="application/json" id="published">' + JSON.stringify(snapshot) + '</script>'
  fs.writeFileSync(path.join(publishDir, 'index.html'), minimalHtml)
  fs.writeFileSync(path.join(publishDir, 'preview.jpg'), 'preview')
  verifyFiles(publishDir)
  // 孤立 hero.webp 应被拦截；正确引用 hero.webp 但缺文件同样应被拦截
  fs.writeFileSync(path.join(publishDir, 'hero.webp'), 'orphan')
  assert.throws(() => verifyFiles(publishDir), /hero\.webp 没有被/)
  fs.writeFileSync(
    path.join(publishDir, 'index.html'),
    '<img class="art" src="hero.webp">' + minimalHtml,
  )
  verifyFiles(publishDir)
  fs.rmSync(path.join(publishDir, 'hero.webp'))
  assert.throws(() => verifyFiles(publishDir), /缺少主视觉文件/)
  fs.writeFileSync(path.join(publishDir, 'index.html'), minimalHtml)
  fs.mkdirSync(path.join(publishDir, 'music'))
  for (const name of [
    'song.mp3',
    'clip.m4a',
    'clip.ogg',
    'clip.wav',
    'clip.flac',
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'logo.svg',
  ])
    fs.writeFileSync(path.join(publishDir, 'music', name), 'x')
  verifyFiles(publishDir)
  fs.writeFileSync(path.join(publishDir, 'music', 'evil.html'), '<script></script>')
  assert.throws(() => verifyFiles(publishDir), /music\/evil\.html/)
  fs.rmSync(path.join(publishDir, 'music', 'evil.html'))
  fs.writeFileSync(path.join(publishDir, 'music', 'evil.js'), 'alert(1)')
  assert.throws(() => verifyFiles(publishDir), /music\/evil\.js/)
  fs.rmSync(path.join(publishDir, 'music', 'evil.js'))
  fs.writeFileSync(path.join(publishDir, 'music', 'notes.txt'), 'x')
  assert.throws(() => verifyFiles(publishDir), /music\/notes\.txt/)
  fs.rmSync(path.join(publishDir, 'music', 'notes.txt'))
  fs.mkdirSync(path.join(publishDir, 'music', 'album'))
  assert.throws(() => verifyFiles(publishDir), /music\/album/)
  fs.rmdirSync(path.join(publishDir, 'music', 'album'))
  verifyFiles(publishDir)
  fs.rmSync(path.join(publishDir, 'music'), { recursive: true })
  verifyFiles(publishDir)
  fs.writeFileSync(path.join(publishDir, 'music'), 'not a folder')
  assert.throws(() => verifyFiles(publishDir), /site\/music/)
} finally {
  fs.rmSync(publishDir, { recursive: true, force: true })
}

console.log('Unit tests passed')
